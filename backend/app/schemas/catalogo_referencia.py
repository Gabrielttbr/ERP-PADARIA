from decimal import Decimal
from typing import Optional

from pydantic import BaseModel, Field

from app.services.catalogo_referencia_service import LIMITE_CARRINHO


class ItemCatalogoRead(BaseModel):
    codigo_barras: str
    nome: str
    categoria: Optional[str] = None
    categoria_principal: Optional[str] = None
    unidade_medida: str
    preco_referencia: Optional[Decimal] = None
    imagem_url: Optional[str] = None
    produto_id: Optional[int] = None
    preco_atual: Optional[Decimal] = None
    ja_cadastrado: bool


class PaginaCatalogo(BaseModel):
    itens: list[ItemCatalogoRead]
    total: int
    pagina: int
    por_pagina: int


class CategoriaCatalogo(BaseModel):
    nome: str
    total: int


class ItemAplicarIn(BaseModel):
    codigo_barras: str = Field(..., min_length=1, max_length=50)
    preco_venda: Decimal
    preco_custo: Optional[Decimal] = None
    estoque: Optional[Decimal] = None


class AplicarIn(BaseModel):
    itens: list[ItemAplicarIn] = Field(..., max_length=LIMITE_CARRINHO)


class ResultadoItemRead(BaseModel):
    codigo_barras: str
    nome: str
    status: str
    mensagem: Optional[str] = None
    preco_anterior: Optional[Decimal] = None
    preco_novo: Optional[Decimal] = None


class ResumoAplicarRead(BaseModel):
    criados: int
    atualizados: int
    com_erro: int
    categorias_criadas: list[str]
    aplicado: bool
    detalhes: list[ResultadoItemRead]
