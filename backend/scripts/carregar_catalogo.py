"""Carrega no banco os catálogos de referência embarcados (app/data/catalogo_*.csv).

Uso (a partir de backend/, com o venv):
    python -m scripts.carregar_catalogo

Roda no ATUALIZAR_SISTEMA.bat / atualizar.sh logo depois do git pull (a
instalação faz o mesmo pelo init_db.py, e o sistema repete a cada inicialização).
Só carrega o arquivo que mudou desde a última carga e nunca duplica código de
barras. Não mexe em `produtos` (preço, estoque e cadastro do cliente).
Sai com código 0 mesmo se falhar: o catálogo é só consulta e não pode
interromper a atualização. O próximo boot tenta de novo.
"""
import asyncio
import sys


async def _carregar() -> None:
    from app.database import AsyncSessionLocal, engine
    from app.migrations import aplicar_migracoes_aditivas, garantir_tabelas_novas
    from app.services.catalogo_referencia_service import sincronizar_todos

    engine.sync_engine.echo = False  # APP_DEBUG=true liga o log de SQL: aqui só polui a saída
    await garantir_tabelas_novas(engine)
    await aplicar_migracoes_aditivas(engine)
    async with AsyncSessionLocal() as db:
        resultado = await sincronizar_todos(db)
        await db.commit()
    await engine.dispose()
    for origem, novos in resultado.items():
        if novos is None:
            print(f"  [OK] catálogo '{origem}': sem mudança")
        else:
            print(f"  [OK] catálogo '{origem}': {novos:,} produtos novos")


def main() -> int:
    try:
        asyncio.run(_carregar())
    except Exception as exc:  # noqa: BLE001 — não pode derrubar a atualização
        print(f"  [AVISO] catálogo de produtos não carregado agora ({exc}). "
              f"Ele será carregado quando o sistema iniciar.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
