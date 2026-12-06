"""Catálogo de referência: produtos de mercado (Hirota + demais redes) usados só para
consulta. O cliente escolhe os que vende, informa o preço dele, e só então
eles viram `Produto` de verdade. Nada no PDV/estoque lê esta tabela.
"""
from datetime import datetime
from decimal import Decimal
from typing import Optional

from sqlalchemy import DateTime, Index, Integer, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.utils.tempo import agora


class ProdutoReferencia(Base):
    __tablename__ = "produtos_referencia"
    __table_args__ = (
        UniqueConstraint("origem", "codigo_barras", name="produtos_referencia_origem_barras_unique"),
        # Um código de barras aparece uma vez só no catálogo inteiro, seja qual for a
        # origem. Em quem já está rodando, quem cria este índice é app/migrations.py.
        Index("produtos_referencia_barras_unique", "codigo_barras", unique=True),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    origem: Mapped[str] = mapped_column(String(30), nullable=False, index=True)
    codigo_barras: Mapped[str] = mapped_column(String(50), nullable=False, index=True)
    nome: Mapped[str] = mapped_column(String(150), nullable=False, index=True)
    categoria_path: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    categoria_principal: Mapped[Optional[str]] = mapped_column(String(80), nullable=True, index=True)
    unidade_medida: Mapped[str] = mapped_column(String(5), nullable=False, default="un")
    preco_referencia: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2), nullable=True)
    imagem_url: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    atualizado_em: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=agora)


class CargaCatalogoReferencia(Base):
    """Qual arquivo de catálogo já foi carregado (por origem) — evita recarregar
    os ~10 mil itens a cada boot; só recarrega quando o arquivo muda."""

    __tablename__ = "cargas_catalogo_referencia"

    origem: Mapped[str] = mapped_column(String(30), primary_key=True)
    arquivo_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    total_itens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    carregado_em: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=agora)
