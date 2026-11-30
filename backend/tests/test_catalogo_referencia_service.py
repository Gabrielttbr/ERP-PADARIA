"""Catálogo de referência: carga do CSV (só quando muda), busca, e aplicar
(cria produto novo com estoque 0 / atualiza só o preço do existente)."""

from decimal import Decimal

from sqlalchemy import func, select

from app.models.produto import Categoria, Produto
from app.models.produto_referencia import ProdutoReferencia
from app.services.catalogo_referencia_service import (
    ItemAplicar, aplicar, carregar_catalogo, listar, listar_categorias,
    sincronizar_catalogo_referencia,
)
from tests.factories import criar_produto
from app.schemas.catalogo_referencia import AplicarIn
import pytest
from pydantic import ValidationError

CSV = (
    "﻿codigo_barras,nome,categoria,unidade,preco_referencia,imagem_url\n"
    "7891048064023,Sagu Dr Oetker 250g Morango,Matinais e Sobremesas / Gelatinas,UN,15.98,http://img/1.jpg\n"
    "00047845,Sassami De Frango 600g,Carnes / Aves,KG,24.98,\n"
    ",Sem Codigo,Padaria,UN,1.00,\n"
    "7891048064023,Duplicado,Padaria,UN,1.00,\n"
    "789000000001,Pão Francês,Padaria / Pães,UN,0.90,\n"
).encode("utf-8")


async def _total_ref(db) -> int:
    return (await db.execute(select(func.count()).select_from(ProdutoReferencia))).scalar_one()


async def test_carga_ignora_sem_codigo_e_duplicado_e_mapeia_unidade(db):
    total = await carregar_catalogo(db, CSV, "hirota")
    assert total == 3

    sagu = (await db.execute(
        select(ProdutoReferencia).where(ProdutoReferencia.codigo_barras == "7891048064023")
    )).scalar_one()
    assert sagu.nome == "Sagu Dr Oetker 250g Morango"
    assert sagu.categoria_principal == "Matinais e Sobremesas"
    assert sagu.preco_referencia == Decimal("15.98")

    frango = (await db.execute(
        select(ProdutoReferencia).where(ProdutoReferencia.codigo_barras == "00047845")
    )).scalar_one()
    assert frango.unidade_medida == "kg"


async def test_sincronizar_so_recarrega_quando_o_arquivo_muda(db, tmp_path):
    arq = tmp_path / "catalogo_hirota.csv"
    arq.write_bytes(CSV)

    assert await sincronizar_catalogo_referencia(db, arquivo=arq) == 3
    assert await sincronizar_catalogo_referencia(db, arquivo=arq) is None  # mesmo hash
    assert await _total_ref(db) == 3

    arq.write_bytes(CSV + b"789000000002,Bolo,Padaria,UN,10.00,\n")
    assert await sincronizar_catalogo_referencia(db, arquivo=arq) == 4
    assert await _total_ref(db) == 4


async def test_listar_busca_por_palavras_e_marca_ja_cadastrado(db):
    await carregar_catalogo(db, CSV, "hirota")
    p = await criar_produto(db, preco_venda="1.20", estoque="10", nome="Pão Francês")
    p.codigo_barras = "789000000001"
    await db.flush()

    itens, total = await listar(db, busca="sagu morango")
    assert total == 1 and itens[0].codigo_barras == "7891048064023"
    assert itens[0].ja_cadastrado is False

    itens, _ = await listar(db, busca="789000000001")
    assert itens[0].ja_cadastrado is True
    assert itens[0].preco_atual == Decimal("1.20")

    _, total = await listar(db, ocultar_cadastrados=True)
    assert total == 2

    cats = dict(await listar_categorias(db))
    assert cats == {"Carnes": 1, "Matinais e Sobremesas": 1, "Padaria": 1}


async def test_aplicar_cria_produto_com_estoque_zero_e_categoria_nova(db):
    await carregar_catalogo(db, CSV, "hirota")

    resumo = await aplicar(db, [
        ItemAplicar("7891048064023", Decimal("17.50"), Decimal("12.00")),
        ItemAplicar("00047845", None),  # sem preço: ignorado
    ], confirmar=True)

    assert (resumo.criados, resumo.atualizados, resumo.com_erro) == (1, 0, 0)
    assert resumo.categorias_criadas == ["Matinais e Sobremesas"]

    prod = (await db.execute(select(Produto).where(Produto.codigo_barras == "7891048064023"))).scalar_one()
    assert prod.nome == "Sagu Dr Oetker 250g Morango"
    assert prod.preco_venda == Decimal("17.50")
    assert prod.preco_custo == Decimal("12.00")
    assert prod.estoque_atual == Decimal("999999")  # padrão: cliente não controla estoque
    assert prod.imagem_url == "http://img/1.jpg"
    assert (await db.execute(select(func.count()).select_from(Produto))).scalar_one() == 1


async def test_aplicar_atualiza_so_o_preco_do_existente(db):
    await carregar_catalogo(db, CSV, "hirota")
    p = await criar_produto(db, preco_venda="1.20", estoque="42.000", preco_custo="0.50", nome="Pão da Casa")
    p.codigo_barras = "789000000001"
    await db.flush()

    resumo = await aplicar(db, [ItemAplicar("789000000001", Decimal("1.50"))], confirmar=True)

    assert (resumo.criados, resumo.atualizados) == (0, 1)
    assert resumo.detalhes[0].preco_anterior == Decimal("1.20")
    await db.refresh(p)
    assert p.preco_venda == Decimal("1.50")
    assert p.preco_custo == Decimal("0.50")  # custo não informado: mantém
    assert p.estoque_atual == Decimal("42.000")
    assert p.nome == "Pão da Casa"  # nome do cliente é mantido


async def test_aplicar_usa_categoria_existente_sem_diferenciar_maiusculas(db):
    await carregar_catalogo(db, CSV, "hirota")
    db.add(Categoria(nome="CARNES"))
    await db.flush()

    resumo = await aplicar(db, [ItemAplicar("00047845", Decimal("29.90"))], confirmar=True)

    assert resumo.categorias_criadas == []
    prod = (await db.execute(select(Produto).where(Produto.codigo_barras == "00047845"))).scalar_one()
    assert prod.unidade_medida == "kg"


async def test_aplicar_rejeita_preco_invalido_e_codigo_fora_do_catalogo(db):
    await carregar_catalogo(db, CSV, "hirota")

    resumo = await aplicar(db, [
        ItemAplicar("7891048064023", Decimal("0")),
        ItemAplicar("999999", Decimal("5.00")),
    ], confirmar=True)

    assert resumo.criados == 0
    assert resumo.com_erro == 2


async def test_previa_nao_grava_nada(db):
    await carregar_catalogo(db, CSV, "hirota")
    await db.commit()

    resumo = await aplicar(db, [ItemAplicar("7891048064023", Decimal("17.50"))], confirmar=False)

    assert resumo.aplicado is False
    assert resumo.criados == 1
    assert (await db.execute(select(func.count()).select_from(Produto))).scalar_one() == 0
    assert (await db.execute(select(func.count()).select_from(Categoria))).scalar_one() == 0


async def test_aplicar_usa_estoque_informado_e_nao_mexe_no_estoque_do_existente(db):
    await carregar_catalogo(db, CSV, "hirota")
    p = await criar_produto(db, preco_venda="1.20", estoque="42.000", nome="Pão da Casa")
    p.codigo_barras = "789000000001"
    await db.flush()

    resumo = await aplicar(db, [
        ItemAplicar("7891048064023", Decimal("17.50"), None, Decimal("12")),
        ItemAplicar("789000000001", Decimal("1.50"), None, Decimal("5")),
        ItemAplicar("00047845", Decimal("29.90"), None, Decimal("-1")),
    ], confirmar=True)

    assert (resumo.criados, resumo.atualizados, resumo.com_erro) == (1, 1, 1)
    novo = (await db.execute(select(Produto).where(Produto.codigo_barras == "7891048064023"))).scalar_one()
    assert novo.estoque_atual == Decimal("12")
    await db.refresh(p)
    assert p.estoque_atual == Decimal("42.000")


def test_carrinho_aceita_no_maximo_100_itens():
    item = {"codigo_barras": "1", "preco_venda": "1.00"}
    AplicarIn(itens=[item] * 100)
    with pytest.raises(ValidationError):
        AplicarIn(itens=[item] * 101)
