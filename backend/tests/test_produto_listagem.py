"""Listagem paginada de produtos da tela de Estoque: página, total e filtros
aplicados no banco."""

from app.services.produto_listagem import listar_paginado
from tests.factories import criar_produto


async def _criar(db, nomes):
    produtos = [await criar_produto(db, "1.00", "10", nome=n) for n in nomes]
    await db.commit()
    return produtos


async def test_pagina_traz_so_o_pedaco_pedido_e_o_total(db):
    await _criar(db, [f"Produto {i:02d}" for i in range(1, 8)])

    p1, total = await listar_paginado(db, pagina=1, por_pagina=3)
    p3, _ = await listar_paginado(db, pagina=3, por_pagina=3)

    assert total == 7
    assert [p.nome for p in p1] == ["Produto 01", "Produto 02", "Produto 03"]
    assert [p.nome for p in p3] == ["Produto 07"]


async def test_pagina_alem_do_fim_vem_vazia(db):
    await _criar(db, ["A", "B"])
    itens, total = await listar_paginado(db, pagina=5, por_pagina=10)
    assert itens == [] and total == 2


async def test_nomes_repetidos_nao_se_repetem_entre_paginas(db):
    await _criar(db, ["Pão"] * 5)
    vistos = []
    for pagina in (1, 2, 3):
        itens, _ = await listar_paginado(db, pagina=pagina, por_pagina=2)
        vistos += [p.id for p in itens]
    assert len(vistos) == len(set(vistos)) == 5


async def test_busca_e_categoria_filtram_e_o_total_acompanha(db):
    sonho, bolo, _ = await _criar(db, ["Sonho", "Bolo de Sonho", "Café"])

    itens, total = await listar_paginado(db, q="sonho", por_pagina=1)
    assert total == 2 and len(itens) == 1

    itens, total = await listar_paginado(db, categoria_id=bolo.categoria_id)
    assert total == 1 and itens[0].id == bolo.id


async def test_inativos_ficam_de_fora_por_padrao(db):
    ativo, inativo = await _criar(db, ["Ativo", "Inativo"])
    inativo.ativo = False
    await db.commit()

    itens, total = await listar_paginado(db)
    assert total == 1 and itens[0].id == ativo.id
