import logging
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, JSONResponse

from app.config import get_settings
from app.logging_config import configurar_logs
from app.database import engine, AsyncSessionLocal
from app.migrations import aplicar_migracoes_aditivas, garantir_tabelas_novas
from app.services.produto_diverso import garantir_produto_diverso
from app.services.licenca_service import garantir_registro, situacao_em_cache
from app.services.catalogo_referencia_service import sincronizar_todos
from app.routers import (
    auth,
    usuarios,
    categorias,
    fornecedores,
    produtos,
    estoque,
    caixa,
    vendas,
    compras,
    dashboard,
    relatorios,
    auditoria,
    configuracoes,
    super_admin,
    clientes,
    financeiro,
    licenca,
    catalogo_referencia,
)

settings = get_settings()

# Log em arquivo (backend/logs/app.log) antes de tudo, para pegar erro de startup
configurar_logs(settings.log_dir, settings.log_level)

# Garante que o diretório de uploads existe ANTES de qualquer mount
os.makedirs(settings.upload_dir, exist_ok=True)

# Pasta do frontend compilado (relativa ao backend/)
_FRONTEND_DIST = os.path.join(os.path.dirname(__file__), "..", "..", "frontend", "dist")
_FRONTEND_DIST = os.path.normpath(_FRONTEND_DIST)
_SERVE_FRONTEND = os.path.isdir(_FRONTEND_DIST)


@asynccontextmanager
async def lifespan(app: FastAPI):
    await garantir_tabelas_novas(engine)
    await aplicar_migracoes_aditivas(engine)
    # O PDV depende do produto Diverso (999): garante em toda instalação/atualização
    async with AsyncSessionLocal() as db:
        await garantir_produto_diverso(db)
        await garantir_registro(db)
        await db.commit()
    # Catálogo de referência (Hirota + demais redes): só carrega quando um CSV
    # embarcado muda, e nunca duplica código de barras.
    # Falha aqui não pode derrubar o sistema — o catálogo é só consulta.
    try:
        async with AsyncSessionLocal() as db:
            await sincronizar_todos(db)
            await db.commit()
    except Exception:
        logging.getLogger(__name__).exception("Falha ao carregar o catálogo de referência")
    yield


app = FastAPI(
    title=settings.app_name,
    version="1.9.1",
    docs_url="/api/docs" if settings.app_debug else None,
    redoc_url="/api/redoc" if settings.app_debug else None,
    openapi_url="/api/openapi.json" if settings.app_debug else None,
    lifespan=lifespan,
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Chave de acesso: com a chave vencida, a API recusa tudo (402) menos login,
# a própria rota da chave e o health — é por elas que o cliente cola a chave nova.
_ROTAS_LIVRES_LICENCA = ("/api/health", "/api/auth/", "/api/licenca/")


@app.middleware("http")
async def bloquear_sem_licenca(request: Request, call_next):
    caminho = request.url.path
    if (
        settings.licenca_obrigatoria
        and request.method != "OPTIONS"
        and caminho.startswith("/api/")
        and not caminho.startswith(_ROTAS_LIVRES_LICENCA)
    ):
        situacao = await situacao_em_cache(AsyncSessionLocal)
        if situacao.bloqueada:
            return JSONResponse(
                status_code=402,
                content={"detail": situacao.mensagem, "codigo": "licenca_bloqueada"},
            )
    return await call_next(request)


# Static files (uploads)
app.mount("/uploads", StaticFiles(directory=settings.upload_dir), name="uploads")

# API Routers
PREFIX = "/api"
app.include_router(auth.router,         prefix=f"{PREFIX}/auth",        tags=["Auth"])
app.include_router(usuarios.router,     prefix=f"{PREFIX}/usuarios",     tags=["Usuários"])
app.include_router(categorias.router,   prefix=f"{PREFIX}/categorias",   tags=["Categorias"])
app.include_router(fornecedores.router, prefix=f"{PREFIX}/fornecedores", tags=["Fornecedores"])
app.include_router(produtos.router,     prefix=f"{PREFIX}/produtos",     tags=["Produtos"])
app.include_router(estoque.router,      prefix=f"{PREFIX}/estoque",      tags=["Estoque"])
app.include_router(caixa.router,        prefix=f"{PREFIX}/caixa",        tags=["Caixa"])
app.include_router(vendas.router,       prefix=f"{PREFIX}/vendas",       tags=["Vendas"])
app.include_router(compras.router,      prefix=f"{PREFIX}/compras",      tags=["Compras"])
app.include_router(dashboard.router,    prefix=f"{PREFIX}/dashboard",    tags=["Dashboard"])
app.include_router(relatorios.router,   prefix=f"{PREFIX}/relatorios",   tags=["Relatórios"])
app.include_router(auditoria.router,    prefix=f"{PREFIX}/auditoria",    tags=["Auditoria"])
app.include_router(configuracoes.router,prefix=f"{PREFIX}/configuracoes",tags=["Configurações"])
app.include_router(super_admin.router,  prefix=f"{PREFIX}/super-admin", tags=["Super Admin"])
app.include_router(clientes.router,     prefix=f"{PREFIX}/clientes",    tags=["Clientes"])
app.include_router(financeiro.router,   prefix=f"{PREFIX}/financeiro",  tags=["Financeiro"])
app.include_router(licenca.router,      prefix=f"{PREFIX}/licenca",     tags=["Chave de acesso"])
app.include_router(catalogo_referencia.router, prefix=f"{PREFIX}/catalogo-referencia", tags=["Catálogo de referência"])


@app.get("/api/health")
async def health_check():
    return {"status": "ok", "app": settings.app_name}


# Serve React SPA — must be registered AFTER all API routes
if _SERVE_FRONTEND:
    app.mount("/assets", StaticFiles(directory=os.path.join(_FRONTEND_DIST, "assets")), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    async def spa_fallback(full_path: str):
        index = os.path.join(_FRONTEND_DIST, "index.html")
        return FileResponse(index)
