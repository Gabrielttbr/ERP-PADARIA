"""scripts/importar_catalogo_mercados.py: validação do código de barras e
junção do mesmo produto vindo de várias redes."""

from scripts.importar_catalogo_mercados import (
    canonizar_gtin, consolidar, limpar_categoria, limpar_unidade,
)


def test_canonizar_gtin():
    assert canonizar_gtin("7894900011517") == ("7894900011517", "")
    assert canonizar_gtin("07894900011517") == ("7894900011517", "")  # GTIN-14 com 0
    assert canonizar_gtin(7894900011517.0) == ("7894900011517", "")   # número do Excel
    assert canonizar_gtin("47845") == ("00047845", "")                # Excel comeu os zeros
    assert canonizar_gtin("7894900011518") == (None, "invalido")      # dígito verificador
    assert canonizar_gtin("7,89E+12") == (None, "invalido")
    assert canonizar_gtin("2050000054259") == (None, "interno")       # balança da loja
    assert canonizar_gtin("") == (None, "sem_codigo")
    assert canonizar_gtin(None) == (None, "sem_codigo")


def test_limpar_categoria_e_unidade():
    assert limpar_categoria("Mambo/Adega/Cerveja", "mambo", "Mambo") == "Adega / Cerveja"
    assert limpar_categoria("OBA", "oba", "Oba Hortifruti") == ""
    assert limpar_categoria("Marcas Campeãs - Ypiranga / Marcas Campeãs - Ypiranga", "master", "Master") == ""
    assert limpar_categoria("acougue-e-peixaria / aves", "carrefour", "Carrefour") == "Acougue e peixaria / Aves"
    assert limpar_categoria("alimentos", "extra", "Extra") == "Alimentos"
    assert limpar_unidade("4.3kg") == "KG"
    assert limpar_unidade("un") == "UN"
    assert limpar_unidade("") == "UN"


def test_consolidar_junta_o_mesmo_codigo_de_varias_redes():
    linhas = [
        {"barcode": "7894900011517", "product_name": "Coca Cola 2L", "market": "atacadao",
         "category": "Bebidas/Refrigerantes", "unit": "UN", "regular_price": "10.00", "image_url": "a.jpg"},
        {"barcode": "07894900011517", "product_name": "Refrigerante Coca-Cola 2l", "market": "hirota",
         "category": "", "unit": "UN", "regular_price": "12.00", "image_url": ""},
        {"barcode": "7894900011517", "product_name": "Coca 2L", "market": "swift",
         "category": "Bebidas", "unit": "UN", "regular_price": "11.00", "image_url": "c.jpg"},
        {"barcode": "2050000054259", "product_name": "Peru kg", "market": "swift"},
        {"barcode": "", "product_name": "Banana", "market": "coop"},
        {"barcode": "7896004000015", "product_name": " ", "market": "coop"},
    ]
    produtos, stats = consolidar(linhas)

    assert list(produtos) == ["7894900011517"]
    coca = produtos["7894900011517"]
    assert coca["nome"] == "Refrigerante Coca-Cola 2l"        # Hirota tem prioridade
    assert coca["categoria"] == "Bebidas / Refrigerantes"     # 1ª rede que tem categoria
    assert coca["imagem_url"] == "a.jpg"
    assert coca["preco_referencia"] == "11.00"                # mediana
    assert (stats["interno"], stats["sem_codigo"], stats["sem_nome"], stats["repetidos_entre_redes"]) == (1, 1, 1, 2)
