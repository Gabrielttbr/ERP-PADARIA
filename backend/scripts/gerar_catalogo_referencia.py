"""Gera o CSV enxuto do catálogo de referência que vai junto com o sistema.

Uso (a partir de backend/):
    python scripts/gerar_catalogo_referencia.py <export_do_markets-db.csv> [saida.csv]

Lê o export completo (ex.: hirota_offers_AAAAMMDD_HHMM.csv) e grava só as
colunas que o ERP usa em app/data/catalogo_hirota.csv. Na próxima vez que o
sistema iniciar, o catálogo é recarregado sozinho (o hash do arquivo muda).
"""
import csv
import sys
from pathlib import Path

SAIDA_PADRAO = Path(__file__).resolve().parent.parent / "app" / "data" / "catalogo_hirota.csv"
COLUNAS = ["codigo_barras", "nome", "categoria", "unidade", "preco_referencia", "imagem_url"]


def gerar(entrada: Path, saida: Path) -> int:
    vistos: set[str] = set()
    linhas: list[list[str]] = []
    with entrada.open(encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            barras = (row.get("barcode") or "").strip()
            nome = (row.get("product_name") or "").strip()
            if not barras or not nome or barras in vistos:
                continue
            vistos.add(barras)
            linhas.append([
                barras,
                nome,
                (row.get("category_path") or "").strip(),
                (row.get("unit") or "UN").strip(),
                (row.get("regular_price") or "").strip(),
                (row.get("image_url") or "").strip(),
            ])

    linhas.sort(key=lambda r: r[1].lower())
    saida.parent.mkdir(parents=True, exist_ok=True)
    with saida.open("w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow(COLUNAS)
        w.writerows(linhas)
    return len(linhas)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    total = gerar(Path(sys.argv[1]), Path(sys.argv[2]) if len(sys.argv) > 2 else SAIDA_PADRAO)
    print(f"{total} produtos gravados.")
