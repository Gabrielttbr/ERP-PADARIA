"""Importa a planilha de todas as redes de supermercado para o catálogo de referência.

Uso (a partir de backend/, com o venv):
    python -m scripts.importar_catalogo_mercados <planilha.csv|planilha.xlsx> [--simular] [--sem-banco]

A planilha é a gerada no projeto markets-db (`python -m db.db_manager
export-all-together`), em CSV, ou o .xlsx com a aba "todas_as_redes".

O que faz:
  1. Lê a planilha e valida cada código de barras (só dígitos, dígito verificador
     GTIN, forma canônica sem zeros à esquerda sobrando). Descarta código
     inválido, código interno de loja (EAN-13 começando com 2: produto pesado /
     balança, cada loja usa o seu) e linha sem nome.
  2. Junta as linhas do mesmo código de barras (o mesmo produto em várias
     redes) em UM produto: nome, categoria, unidade e imagem da rede de maior
     prioridade que tiver o dado; preço de referência = mediana das redes.
  3. Acrescenta em app/data/catalogo_mercados.csv só os códigos que ainda não
     estão nele nem no catalogo_hirota.csv. Os itens que já estavam no arquivo
     não mudam. É esse arquivo que vai para os clientes (git pull na atualização,
     ou junto na instalação).
  4. Carrega no banco local só os códigos que ainda não estão em
     produtos_referencia (de nenhuma origem). Nada em `produtos` é alterado.

--simular   mostra o que seria feito, sem gravar o arquivo nem o banco.
--sem-banco grava só o arquivo (o banco carrega na próxima inicialização).
"""
from __future__ import annotations

import argparse
import asyncio
import csv
import re
import statistics
import sys
from collections import Counter
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Iterable, Optional

PASTA_DADOS = Path(__file__).resolve().parent.parent / "app" / "data"
ARQUIVO_MERCADOS = PASTA_DADOS / "catalogo_mercados.csv"
ARQUIVO_HIROTA = PASTA_DADOS / "catalogo_hirota.csv"
COLUNAS = ["codigo_barras", "nome", "categoria", "unidade", "preco_referencia", "imagem_url"]

# Rede de onde vem o nome/categoria/imagem quando o produto aparece em várias.
# Primeiro as que têm nome e categoria mais completos; as que não aparecem
# aqui entram depois, em ordem alfabética.
PRIORIDADE = [
    "hirota", "paodeacucar", "extra", "carrefour", "zaffari", "santaluzia", "mambo",
    "atacadao", "sonda", "tenda", "giga", "samsclub", "swift", "davo", "rossi", "spani",
    "violeta", "bergamini", "master", "barbosa", "xsupermercados", "marche", "coop",
    "oba", "nagumo", "higas",
]
_UNIDADES = {"UN": "UN", "UND": "UN", "UNID": "UN", "KG": "KG", "G": "G", "GR": "G",
             "L": "L", "LT": "L", "ML": "ML", "PCT": "PCT", "PC": "PCT"}
# Categoria que é vitrine/promoção, não categoria de verdade.
_CATEGORIA_INVALIDA = re.compile(r"^(marcas campe|ofertas?\b|promo|destaque|lan[cç]amento)", re.I)


# ── Código de barras ────────────────────────────────────────────────────────────

def _digito_ok(digitos: str) -> bool:
    corpo, dv = digitos[:-1], int(digitos[-1])
    soma = sum(int(c) * (3 if i % 2 == 0 else 1) for i, c in enumerate(reversed(corpo)))
    return (10 - soma % 10) % 10 == dv


def canonizar_gtin(valor) -> tuple[Optional[str], str]:
    """(código canônico, "") ou (None, motivo). Mesma regra do markets-db:
    tira zeros à esquerda e completa até GTIN-8/12/13/14. Conserta o zero que o
    Excel come ("47845" -> "00047845") e recusa notação científica ("7,89E+12")."""
    if valor is None:
        return None, "sem_codigo"
    if isinstance(valor, float):
        if not valor.is_integer():
            return None, "invalido"
        valor = int(valor)
    texto = str(valor).strip()
    if not texto:
        return None, "sem_codigo"
    if re.search(r"[eE][+-]?\d", texto) or not re.fullmatch(r"[\d\s.-]+", texto):
        return None, "invalido"
    digitos = re.sub(r"\D", "", texto).lstrip("0")
    if not digitos:
        return None, "invalido"
    n = len(digitos)
    if n <= 8:
        digitos = digitos.zfill(8)
    elif n <= 12:
        digitos = digitos.zfill(12)
    elif n > 14:
        return None, "invalido"
    if not _digito_ok(digitos):
        return None, "invalido"
    if len(digitos) == 13 and digitos.startswith("2"):
        return None, "interno"
    return digitos, ""


# ── Normalização dos campos ─────────────────────────────────────────────────────

def _nome_bonito(parte: str) -> str:
    if " " not in parte and "-" in parte:  # slug do Carrefour: "acougue-e-peixaria"
        parte = parte.replace("-", " ")
    if parte.islower() or parte.isupper():
        parte = parte.capitalize()
    return parte


def limpar_categoria(categoria: str, rede: str, nome_rede: str) -> str:
    partes = [p.strip() for p in re.split(r"\s*/\s*", categoria or "") if p.strip()]
    # Mambo e Oba põem o nome da rede como primeiro nível.
    while partes and partes[0].lower() in {rede.lower(), (nome_rede or "").lower()}:
        partes.pop(0)
    if partes and partes[0].upper() == "OBA":
        partes.pop(0)
    if not partes or _CATEGORIA_INVALIDA.match(partes[0]):
        return ""
    vistas: list[str] = []
    for p in partes:  # "X / X" (Master) vira "X"
        if not vistas or vistas[-1].lower() != p.lower():
            vistas.append(_nome_bonito(p))
    return " / ".join(vistas)[:200]


def limpar_unidade(unidade: str) -> str:
    # O campo vem livre: "UN", "kg", "4.3kg" (Swift)... fica a sigla do final.
    m = re.search(r"([A-Za-z]+)\s*$", unidade or "")
    return _UNIDADES.get(m.group(1).upper(), "UN") if m else "UN"


def _preco(valor) -> Optional[Decimal]:
    if valor is None or str(valor).strip() == "":
        return None
    try:
        p = Decimal(str(valor).strip().replace(",", "."))
    except InvalidOperation:
        return None
    return p if p > 0 else None


# ── Leitura da planilha ─────────────────────────────────────────────────────────

def ler_planilha(caminho: Path) -> Iterable[dict]:
    if caminho.suffix.lower() in {".xlsx", ".xlsm"}:
        from openpyxl import load_workbook

        wb = load_workbook(caminho, read_only=True, data_only=True)
        ws = wb["todas_as_redes"] if "todas_as_redes" in wb.sheetnames else wb.worksheets[0]
        linhas = ws.iter_rows(values_only=True)
        cabecalho = [str(c or "").strip() for c in next(linhas)]
        for valores in linhas:
            yield dict(zip(cabecalho, valores))
        wb.close()
    else:
        with caminho.open(encoding="utf-8-sig", newline="") as f:
            yield from csv.DictReader(f)


def _ordem(rede: str) -> tuple[int, str]:
    return (PRIORIDADE.index(rede), "") if rede in PRIORIDADE else (len(PRIORIDADE), rede)


def consolidar(linhas: Iterable[dict]) -> tuple[dict[str, dict], Counter]:
    """{código: produto consolidado}, contadores do que foi descartado."""
    stats: Counter = Counter()
    por_codigo: dict[str, list[dict]] = {}
    for row in linhas:
        stats["linhas"] += 1
        codigo, motivo = canonizar_gtin(row.get("barcode"))
        if codigo is None:
            stats[motivo] += 1
            continue
        nome = re.sub(r"\s+", " ", str(row.get("product_name") or "")).strip()
        if not nome:
            stats["sem_nome"] += 1
            continue
        rede = str(row.get("market") or "").strip().lower()
        por_codigo.setdefault(codigo, []).append({
            "rede": rede,
            "nome": nome[:150],
            "categoria": limpar_categoria(str(row.get("category") or ""), rede, str(row.get("store_name") or "")),
            "unidade": limpar_unidade(str(row.get("unit") or "")),
            "preco": _preco(row.get("regular_price")) or _preco(row.get("price")),
            "imagem": str(row.get("image_url") or "").strip()[:500],
        })

    produtos: dict[str, dict] = {}
    for codigo, ofertas in por_codigo.items():
        ofertas.sort(key=lambda o: _ordem(o["rede"]))
        stats["repetidos_entre_redes"] += len(ofertas) - 1
        precos = [o["preco"] for o in ofertas if o["preco"] is not None]
        produtos[codigo] = {
            "codigo_barras": codigo,
            "nome": ofertas[0]["nome"],
            "categoria": next((o["categoria"] for o in ofertas if o["categoria"]), ""),
            "unidade": ofertas[0]["unidade"],
            "preco_referencia": f"{statistics.median(precos):.2f}" if precos else "",
            "imagem_url": next((o["imagem"] for o in ofertas if o["imagem"]), ""),
        }
    return produtos, stats


# ── Arquivo embarcado ───────────────────────────────────────────────────────────

def ler_catalogo_csv(caminho: Path) -> dict[str, dict]:
    if not caminho.is_file():
        return {}
    with caminho.open(encoding="utf-8-sig", newline="") as f:
        return {r["codigo_barras"].strip(): r for r in csv.DictReader(f) if (r.get("codigo_barras") or "").strip()}


def gravar_catalogo_csv(caminho: Path, itens: Iterable[dict]) -> None:
    itens = sorted(itens, key=lambda r: (r["nome"].lower(), r["codigo_barras"]))
    caminho.parent.mkdir(parents=True, exist_ok=True)
    tmp = caminho.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUNAS, extrasaction="ignore")
        w.writeheader()
        w.writerows(itens)
    tmp.replace(caminho)


# ── Banco ───────────────────────────────────────────────────────────────────────

async def _banco(simular: bool, codigos_arquivo: set[str]) -> tuple[int, int, Optional[int]]:
    """(já no catálogo do banco, já cadastrados como produto, inseridos)."""
    from sqlalchemy import select

    from app.database import AsyncSessionLocal, engine
    from app.migrations import aplicar_migracoes_aditivas, garantir_tabelas_novas
    from app.models.produto import Produto
    from app.services.catalogo_referencia_service import (
        ORIGEM_MERCADOS, codigos_no_catalogo, sincronizar_todos,
    )

    engine.sync_engine.echo = False  # APP_DEBUG=true liga o log de SQL: aqui só polui a saída
    await garantir_tabelas_novas(engine)
    await aplicar_migracoes_aditivas(engine)
    async with AsyncSessionLocal() as db:
        no_banco = await codigos_no_catalogo(db)
        produtos = set((await db.execute(
            select(Produto.codigo_barras).where(Produto.codigo_barras.is_not(None))
        )).scalars().all())
        inseridos = None
        if not simular:
            resultado = await sincronizar_todos(db)
            await db.commit()
            inseridos = resultado.get(ORIGEM_MERCADOS) or 0
    await engine.dispose()
    return len(codigos_arquivo & no_banco), len(codigos_arquivo & produtos), inseridos


# ── Principal ───────────────────────────────────────────────────────────────────

def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("planilha", type=Path)
    parser.add_argument("--simular", action="store_true", help="não grava nada, só mostra o resultado")
    parser.add_argument("--sem-banco", action="store_true", help="grava só app/data/catalogo_mercados.csv")
    args = parser.parse_args()
    if not args.planilha.is_file():
        print(f"[ERRO] Planilha não encontrada: {args.planilha}", file=sys.stderr)
        return 1

    produtos, stats = consolidar(ler_planilha(args.planilha))
    hirota = set(ler_catalogo_csv(ARQUIVO_HIROTA))
    arquivo = ler_catalogo_csv(ARQUIVO_MERCADOS)
    novos = {c: p for c, p in produtos.items() if c not in hirota and c not in arquivo}

    print(f"\nPlanilha: {args.planilha}")
    print(f"  linhas lidas ........................ {stats['linhas']:>8,}")
    print(f"  sem código de barras (descartadas) .. {stats['sem_codigo']:>8,}")
    print(f"  código inválido (descartadas) ....... {stats['invalido']:>8,}")
    print(f"  código interno de loja, 2xx ......... {stats['interno']:>8,}")
    print(f"  sem nome (descartadas) .............. {stats['sem_nome']:>8,}")
    print(f"  mesmo produto em mais de uma rede ... {stats['repetidos_entre_redes']:>8,}  (juntados)")
    print(f"  produtos únicos na planilha ......... {len(produtos):>8,}")
    print(f"  já no catalogo_hirota.csv ........... {len(set(produtos) & hirota):>8,}")
    print(f"  já no catalogo_mercados.csv ......... {len(set(produtos) & set(arquivo)):>8,}")
    print(f"  NOVOS para o catálogo ............... {len(novos):>8,}")

    final = {**arquivo, **novos}
    if args.simular:
        print(f"\n[SIMULAÇÃO] catalogo_mercados.csv ficaria com {len(final):,} itens (hoje {len(arquivo):,}).")
    elif novos:
        gravar_catalogo_csv(ARQUIVO_MERCADOS, final.values())
        print(f"\n[OK] {ARQUIVO_MERCADOS} agora tem {len(final):,} itens (+{len(novos):,}).")
    else:
        print("\n[OK] Nenhum produto novo: catalogo_mercados.csv não mudou.")

    if args.sem_banco:
        return 0
    no_banco, cadastrados, inseridos = asyncio.run(_banco(args.simular, set(final)))
    print(f"\nBanco local:")
    print(f"  itens do arquivo já no catálogo ..... {no_banco:>8,}")
    print(f"  já cadastrados como produto do PDV .. {cadastrados:>8,}  (aparecem como 'já cadastrado')")
    if inseridos is None:
        print(f"  [SIMULAÇÃO] entrariam no catálogo ... {len(final) - no_banco:>8,}")
    else:
        print(f"  inseridos agora ..................... {inseridos:>8,}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
