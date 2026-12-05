"""Listagem paginada de produtos (tela de Estoque).

Clientes têm milhares de produtos: a tela pede uma página por vez, com os
filtros aplicados no banco, em vez de carregar a base inteira no navegador.
"""
from typing import Optional

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.produto import Produto


def filtros_produto(
    q: Optional[str] = None,
    categoria_id: Optional[int] = None,
    apenas_ativos: bool = True,
    estoque_baixo: bool = False,
) -> list:
    filtros = []
    if apenas_ativos:
        filtros.append(Produto.ativo.is_(True))
    if categoria_id:
        filtros.append(Produto.categoria_id == categoria_id)
    q = (q or "").strip()
    if q:
        filtros.append(or_(Produto.nome.ilike(f"%{q}%"), Produto.codigo_barras == q))
    if estoque_baixo:
        filtros.append(Produto.estoque_atual <= Produto.estoque_minimo)
        filtros.append(Produto.estoque_minimo > 0)
    return filtros


async def listar_paginado(
    db: AsyncSession,
    q: Optional[str] = None,
    categoria_id: Optional[int] = None,
    apenas_ativos: bool = True,
    estoque_baixo: bool = False,
    pagina: int = 1,
    por_pagina: int = 50,
) -> tuple[list[Produto], int]:
    filtros = filtros_produto(q, categoria_id, apenas_ativos, estoque_baixo)

    total = (await db.execute(
        select(func.count()).select_from(Produto).where(*filtros)
    )).scalar_one()

    # Ordena também por id: nomes repetidos não "pulam" entre páginas.
    produtos = (await db.execute(
        select(Produto).where(*filtros)
        .order_by(Produto.nome, Produto.id)
        .offset((pagina - 1) * por_pagina)
        .limit(por_pagina)
    )).scalars().all()
    return list(produtos), total
