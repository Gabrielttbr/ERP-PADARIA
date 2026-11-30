"""Catálogo de referência (ex.: Hirota) → cadastro de produtos do cliente.

- `sincronizar_catalogo_referencia`: roda no boot. Carrega o CSV que vai junto
  com o sistema (app/data/catalogo_<origem>.csv) na tabela `produtos_referencia`,
  só quando o arquivo mudou (hash). Nunca toca em `produtos`.
- `listar` / `listar_categorias`: a busca que o cliente usa na tela.
- `aplicar`: os itens em que o cliente digitou preço viram `Produto` (ou, se o
  código de barras já existe, só atualiza o preço). O estoque de produto já
  cadastrado nunca é alterado; produto novo nasce com o estoque informado ou,
  por padrão, 999999 (o cliente não controla estoque desses itens).
  `confirmar=False` = prévia (rollback). Máximo de LIMITE_CARRINHO itens por vez.
"""
import csv
import hashlib
import io
import logging
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Optional

from sqlalchemy import and_, delete, func, insert, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.produto import Categoria, Produto
from app.models.produto_referencia import CargaCatalogoReferencia, ProdutoReferencia
from app.utils.tempo import agora

log = logging.getLogger(__name__)

PASTA_DADOS = Path(__file__).resolve().parent.parent / "data"
ORIGEM_PADRAO = "hirota"
_UNIDADES = {"UN": "un", "KG": "kg", "G": "g", "L": "l", "ML": "ml", "PCT": "pct"}
_LOTE = 500
LIMITE_CARRINHO = 100
ESTOQUE_PADRAO = Decimal("999999")
_ESTOQUE_MAXIMO = Decimal("9999999")  # Numeric(10,3)


# ── Carga (boot) ────────────────────────────────────────────────────────────────

def _dec(valor) -> Optional[Decimal]:
    if valor is None or str(valor).strip() == "":
        return None
    try:
        return Decimal(str(valor).strip().replace(",", "."))
    except InvalidOperation:
        return None


def ler_csv_catalogo(conteudo: bytes, origem: str) -> list[dict]:
    """CSV enxuto (scripts/gerar_catalogo_referencia.py) → linhas para inserir.
    Ignora linha sem código/nome e código repetido (fica o primeiro)."""
    texto = conteudo.decode("utf-8-sig")
    agora_ = agora()
    vistos: set[str] = set()
    linhas: list[dict] = []
    for row in csv.DictReader(io.StringIO(texto)):
        barras = (row.get("codigo_barras") or "").strip()[:50]
        nome = (row.get("nome") or "").strip()[:150]
        if not barras or not nome or barras in vistos:
            continue
        vistos.add(barras)
        categoria = (row.get("categoria") or "").strip()
        principal = categoria.split("/")[0].strip()[:80] or None
        linhas.append({
            "origem": origem,
            "codigo_barras": barras,
            "nome": nome,
            "categoria_path": categoria[:200] or None,
            "categoria_principal": principal,
            "unidade_medida": _UNIDADES.get((row.get("unidade") or "UN").strip().upper(), "un"),
            "preco_referencia": _dec(row.get("preco_referencia")),
            "imagem_url": (row.get("imagem_url") or "").strip()[:500] or None,
            "atualizado_em": agora_,
        })
    return linhas


async def carregar_catalogo(db: AsyncSession, conteudo: bytes, origem: str) -> int:
    """Substitui o catálogo da origem pelo conteúdo do CSV. A tabela é só de
    consulta (nada aponta para ela), então trocar tudo é seguro e rápido."""
    linhas = ler_csv_catalogo(conteudo, origem)
    await db.execute(delete(ProdutoReferencia).where(ProdutoReferencia.origem == origem))
    for i in range(0, len(linhas), _LOTE):
        await db.execute(insert(ProdutoReferencia), linhas[i:i + _LOTE])

    hash_ = hashlib.sha256(conteudo).hexdigest()
    carga = await db.get(CargaCatalogoReferencia, origem)
    if carga is None:
        db.add(CargaCatalogoReferencia(origem=origem, arquivo_hash=hash_, total_itens=len(linhas), carregado_em=agora()))
    else:
        carga.arquivo_hash = hash_
        carga.total_itens = len(linhas)
        carga.carregado_em = agora()
    await db.flush()
    return len(linhas)


async def sincronizar_catalogo_referencia(
    db: AsyncSession, origem: str = ORIGEM_PADRAO, arquivo: Optional[Path] = None
) -> Optional[int]:
    """Carrega o CSV da origem se ele mudou desde a última carga.
    Retorna o total carregado, ou None se não precisou (ou não há arquivo)."""
    arquivo = arquivo or PASTA_DADOS / f"catalogo_{origem}.csv"
    if not arquivo.is_file():
        return None
    conteudo = arquivo.read_bytes()
    hash_ = hashlib.sha256(conteudo).hexdigest()
    carga = await db.get(CargaCatalogoReferencia, origem)
    if carga is not None and carga.arquivo_hash == hash_:
        return None
    total = await carregar_catalogo(db, conteudo, origem)
    log.info("Catálogo de referência '%s' carregado: %d itens", origem, total)
    return total


# ── Consulta ────────────────────────────────────────────────────────────────────

@dataclass
class ItemCatalogo:
    codigo_barras: str
    nome: str
    categoria: Optional[str]
    categoria_principal: Optional[str]
    unidade_medida: str
    preco_referencia: Optional[Decimal]
    imagem_url: Optional[str]
    produto_id: Optional[int]
    preco_atual: Optional[Decimal]
    ja_cadastrado: bool


def _join_produto():
    return and_(Produto.codigo_barras == ProdutoReferencia.codigo_barras, Produto.deleted_at.is_(None))


async def listar(
    db: AsyncSession,
    busca: Optional[str] = None,
    categoria: Optional[str] = None,
    ocultar_cadastrados: bool = False,
    pagina: int = 1,
    por_pagina: int = 50,
    origem: str = ORIGEM_PADRAO,
) -> tuple[list[ItemCatalogo], int]:
    filtros = [ProdutoReferencia.origem == origem]
    busca = (busca or "").strip()
    if busca:
        if busca.isdigit():
            filtros.append(or_(
                ProdutoReferencia.codigo_barras == busca,
                ProdutoReferencia.codigo_barras.like(f"{busca}%"),
            ))
        else:
            for palavra in busca.split():
                filtros.append(ProdutoReferencia.nome.ilike(f"%{palavra}%"))
    if categoria:
        filtros.append(ProdutoReferencia.categoria_principal == categoria)
    if ocultar_cadastrados:
        filtros.append(Produto.id.is_(None))

    base = select(ProdutoReferencia, Produto.id, Produto.preco_venda, Produto.ativo).outerjoin(
        Produto, _join_produto()
    ).where(*filtros)

    total = (await db.execute(
        select(func.count()).select_from(
            select(ProdutoReferencia.id).outerjoin(Produto, _join_produto()).where(*filtros).subquery()
        )
    )).scalar_one()

    # Código exato primeiro (quando bipa), depois alfabético.
    ordem = [ProdutoReferencia.nome]
    if busca.isdigit():
        ordem.insert(0, (ProdutoReferencia.codigo_barras != busca))
    rows = (await db.execute(
        base.order_by(*ordem).offset((max(pagina, 1) - 1) * por_pagina).limit(por_pagina)
    )).all()

    itens = [
        ItemCatalogo(
            codigo_barras=ref.codigo_barras, nome=ref.nome, categoria=ref.categoria_path,
            categoria_principal=ref.categoria_principal, unidade_medida=ref.unidade_medida,
            preco_referencia=ref.preco_referencia, imagem_url=ref.imagem_url,
            produto_id=pid, preco_atual=preco, ja_cadastrado=pid is not None and bool(ativo),
        )
        for ref, pid, preco, ativo in rows
    ]
    return itens, total


async def listar_categorias(db: AsyncSession, origem: str = ORIGEM_PADRAO) -> list[tuple[str, int]]:
    rows = (await db.execute(
        select(ProdutoReferencia.categoria_principal, func.count())
        .where(ProdutoReferencia.origem == origem, ProdutoReferencia.categoria_principal.is_not(None))
        .group_by(ProdutoReferencia.categoria_principal)
        .order_by(ProdutoReferencia.categoria_principal)
    )).all()
    return [(nome, total) for nome, total in rows]


# ── Aplicar (vira Produto) ──────────────────────────────────────────────────────

@dataclass
class ItemAplicar:
    codigo_barras: str
    preco_venda: Optional[Decimal]
    preco_custo: Optional[Decimal] = None
    estoque: Optional[Decimal] = None


@dataclass
class ResultadoItem:
    codigo_barras: str
    nome: str
    status: str  # criado | atualizado | erro
    mensagem: Optional[str] = None
    preco_anterior: Optional[Decimal] = None
    preco_novo: Optional[Decimal] = None


@dataclass
class ResumoAplicar:
    criados: int = 0
    atualizados: int = 0
    com_erro: int = 0
    categorias_criadas: list[str] = field(default_factory=list)
    aplicado: bool = False
    detalhes: list[ResultadoItem] = field(default_factory=list)


async def aplicar(
    db: AsyncSession,
    itens: list[ItemAplicar],
    confirmar: bool,
    origem: str = ORIGEM_PADRAO,
) -> ResumoAplicar:
    resumo = ResumoAplicar()
    itens = [i for i in itens if i.codigo_barras and i.preco_venda is not None]
    if not itens:
        resumo.aplicado = confirmar
        return resumo

    codigos = list({i.codigo_barras.strip() for i in itens})
    refs = {
        r.codigo_barras: r for r in (await db.execute(
            select(ProdutoReferencia).where(
                ProdutoReferencia.origem == origem, ProdutoReferencia.codigo_barras.in_(codigos)
            )
        )).scalars().all()
    }
    produtos = {
        p.codigo_barras: p for p in (await db.execute(
            select(Produto).where(Produto.codigo_barras.in_(codigos))
        )).scalars().all()
    }
    # Mesma regra do import Excel: categoria casada pelo nome, sem diferenciar maiúsculas.
    # Prefere a categoria raiz quando há nomes repetidos em níveis diferentes.
    cats: dict[str, Categoria] = {}
    for c in (await db.execute(select(Categoria).order_by(Categoria.parent_id.is_not(None)))).scalars().all():
        cats.setdefault(c.nome.strip().lower(), c)

    now = agora()
    vistos: set[str] = set()
    for item in itens:
        codigo = item.codigo_barras.strip()
        if codigo in vistos:
            continue
        vistos.add(codigo)
        ref = refs.get(codigo)
        produto = produtos.get(codigo)
        nome = ref.nome if ref else (produto.nome if produto else codigo)

        if item.preco_venda <= 0:
            resumo.com_erro += 1
            resumo.detalhes.append(ResultadoItem(codigo, nome, "erro", "Preço de venda deve ser maior que zero."))
            continue
        if item.preco_custo is not None and item.preco_custo < 0:
            resumo.com_erro += 1
            resumo.detalhes.append(ResultadoItem(codigo, nome, "erro", "Preço de custo não pode ser negativo."))
            continue
        if item.estoque is not None and not (0 <= item.estoque <= _ESTOQUE_MAXIMO):
            resumo.com_erro += 1
            resumo.detalhes.append(ResultadoItem(codigo, nome, "erro", "Estoque deve estar entre 0 e 9.999.999."))
            continue

        if produto is not None:
            anterior = produto.preco_venda
            if confirmar:
                produto.preco_venda = item.preco_venda
                if item.preco_custo is not None:
                    produto.preco_custo = item.preco_custo
                if produto.deleted_at is not None or not produto.ativo:
                    # Código de barras é único: o excluído volta em vez de duplicar.
                    produto.deleted_at = None
                    produto.ativo = True
                produto.updated_at = now
            resumo.atualizados += 1
            resumo.detalhes.append(ResultadoItem(codigo, nome, "atualizado", None, anterior, item.preco_venda))
            continue

        if ref is None:
            resumo.com_erro += 1
            resumo.detalhes.append(ResultadoItem(codigo, nome, "erro", "Código não encontrado no catálogo."))
            continue

        nome_cat = ref.categoria_principal or "Outros"
        categoria = cats.get(nome_cat.lower())
        if categoria is None:
            categoria = Categoria(nome=nome_cat, ativo=True, created_at=now, updated_at=now)
            db.add(categoria)
            await db.flush()
            cats[nome_cat.lower()] = categoria
            resumo.categorias_criadas.append(nome_cat)

        db.add(Produto(
            codigo_barras=codigo, nome=ref.nome, categoria_id=categoria.id,
            unidade_medida=ref.unidade_medida,
            preco_custo=item.preco_custo if item.preco_custo is not None else Decimal("0.00"),
            preco_venda=item.preco_venda,
            estoque_atual=item.estoque if item.estoque is not None else ESTOQUE_PADRAO,
            estoque_minimo=Decimal("0.000"),
            imagem_url=ref.imagem_url, ativo=True, created_at=now, updated_at=now,
        ))
        resumo.criados += 1
        resumo.detalhes.append(ResultadoItem(codigo, nome, "criado", None, None, item.preco_venda))

    if confirmar:
        await db.flush()
    else:
        await db.rollback()
    resumo.aplicado = confirmar
    return resumo
