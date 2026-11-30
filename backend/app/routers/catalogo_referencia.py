from dataclasses import asdict
from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.dependencies.auth import require_estoque
from app.models.usuario import Usuario
from app.schemas.catalogo_referencia import (
    AplicarIn, CategoriaCatalogo, ItemCatalogoRead, PaginaCatalogo, ResumoAplicarRead,
)
from app.services import catalogo_referencia_service as svc

router = APIRouter()


@router.get("", response_model=PaginaCatalogo)
async def listar_catalogo(
    q: Optional[str] = Query(None, description="Nome ou código de barras"),
    categoria: Optional[str] = None,
    ocultar_cadastrados: bool = False,
    pagina: int = Query(1, ge=1),
    por_pagina: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: Usuario = Depends(require_estoque),
):
    itens, total = await svc.listar(db, q, categoria, ocultar_cadastrados, pagina, por_pagina)
    return PaginaCatalogo(
        itens=[ItemCatalogoRead(**asdict(i)) for i in itens],
        total=total, pagina=pagina, por_pagina=por_pagina,
    )


@router.get("/categorias", response_model=list[CategoriaCatalogo])
async def categorias_catalogo(
    db: AsyncSession = Depends(get_db),
    current_user: Usuario = Depends(require_estoque),
):
    return [CategoriaCatalogo(nome=n, total=t) for n, t in await svc.listar_categorias(db)]


@router.post("/aplicar", response_model=ResumoAplicarRead)
async def aplicar_catalogo(
    payload: AplicarIn,
    confirmar: bool = False,
    db: AsyncSession = Depends(get_db),
    current_user: Usuario = Depends(require_estoque),
):
    itens = [svc.ItemAplicar(i.codigo_barras, i.preco_venda, i.preco_custo, i.estoque) for i in payload.itens]
    resumo = await svc.aplicar(db, itens, confirmar=confirmar)
    return ResumoAplicarRead(**asdict(resumo))
