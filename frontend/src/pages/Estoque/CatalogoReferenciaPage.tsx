import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import { Link } from 'react-router-dom'
import toast from 'react-hot-toast'
import { api } from '@/config/api'
import { formatBRL } from '@/utils/currency'
import { mensagemErro } from '@/utils/erro'

/**
 * Catálogo de referência (Hirota): o cliente busca/bipa um produto, digita o
 * preço DELE e, ao confirmar, só os itens com preço viram produto. Os preços
 * digitados ficam no localStorage até serem aplicados — dá pra fazer aos poucos.
 */

interface ItemCatalogo {
  codigo_barras: string
  nome: string
  categoria?: string | null
  categoria_principal?: string | null
  unidade_medida: string
  preco_referencia?: number | null
  imagem_url?: string | null
  produto_id?: number | null
  preco_atual?: number | null
  ja_cadastrado: boolean
}

interface PaginaCatalogo {
  itens: ItemCatalogo[]
  total: number
  pagina: number
  por_pagina: number
}

interface CategoriaCatalogo { nome: string; total: number }

interface Rascunho { preco_venda: number; preco_custo?: number; nome: string }

interface ResultadoItem {
  codigo_barras: string
  nome: string
  status: 'criado' | 'atualizado' | 'erro'
  mensagem?: string | null
  preco_anterior?: number | null
  preco_novo?: number | null
}

interface ResumoAplicar {
  criados: number
  atualizados: number
  com_erro: number
  categorias_criadas: string[]
  aplicado: boolean
  detalhes: ResultadoItem[]
}

const STORAGE_KEY = 'catalogo-referencia:rascunho'
const POR_PAGINA = 50

function carregarRascunho(): Record<string, Rascunho> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
  } catch {
    return {}
  }
}

/** Campo de preço no estilo do resto do sistema: digita só números, entra pelos centavos. */
function PrecoInput({
  valor, onChange, onEnter, inputRef, placeholder = 'R$ 0,00', destaque = false,
}: {
  valor?: number
  onChange: (v?: number) => void
  onEnter?: () => void
  inputRef?: (el: HTMLInputElement | null) => void
  placeholder?: string
  destaque?: boolean
}) {
  const centavos = valor ? Math.round(valor * 100) : 0
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); onEnter?.(); return }
    if (e.key === 'Tab') return
    if (e.key === 'Backspace' || e.key === 'Delete') {
      e.preventDefault()
      const novo = Math.floor(centavos / 10)
      onChange(novo > 0 ? novo / 100 : undefined)
      return
    }
    if (!/^\d$/.test(e.key)) return
    e.preventDefault()
    const novo = centavos * 10 + Number(e.key)
    if (novo > 99999999) return
    onChange(novo / 100)
  }
  return (
    <input
      ref={inputRef}
      type="text"
      inputMode="numeric"
      value={valor ? formatBRL(valor) : ''}
      placeholder={placeholder}
      onKeyDown={onKeyDown}
      onChange={() => { /* controlado pelo onKeyDown */ }}
      className="input w-28 text-right font-mono text-sm"
      style={destaque ? { borderColor: 'var(--clr-green)', background: 'var(--clr-green-pale)', fontWeight: 600 } : undefined}
    />
  )
}

export default function CatalogoReferenciaPage() {
  const qc = useQueryClient()
  const buscaRef = useRef<HTMLInputElement>(null)
  const precoRefs = useRef<Record<string, HTMLInputElement | null>>({})

  const [buscaDigitada, setBuscaDigitada] = useState('')
  const [busca, setBusca] = useState('')
  const [categoria, setCategoria] = useState('')
  const [ocultarCadastrados, setOcultarCadastrados] = useState(false)
  const [pagina, setPagina] = useState(1)
  const [rascunho, setRascunho] = useState<Record<string, Rascunho>>(carregarRascunho)
  const [mostrarCusto, setMostrarCusto] = useState(false)
  const [previa, setPrevia] = useState<ResumoAplicar | null>(null)
  const [focarPrimeiro, setFocarPrimeiro] = useState(false)

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rascunho))
  }, [rascunho])

  // Busca por nome com debounce; código de barras (Enter) busca na hora.
  useEffect(() => {
    const t = setTimeout(() => { setBusca(buscaDigitada.trim()); setPagina(1) }, 350)
    return () => clearTimeout(t)
  }, [buscaDigitada])

  const { data, isLoading, isFetching } = useQuery(
    ['catalogo-referencia', busca, categoria, ocultarCadastrados, pagina],
    () => api.get<PaginaCatalogo>('/catalogo-referencia', {
      params: {
        q: busca || undefined,
        categoria: categoria || undefined,
        ocultar_cadastrados: ocultarCadastrados,
        pagina,
        por_pagina: POR_PAGINA,
      },
    }).then(r => r.data),
    { keepPreviousData: true }
  )

  const { data: categorias = [] } = useQuery(
    'catalogo-referencia-categorias',
    () => api.get<CategoriaCatalogo[]>('/catalogo-referencia/categorias').then(r => r.data),
    { staleTime: 5 * 60 * 1000 }
  )

  const itens = data?.itens ?? []
  const total = data?.total ?? 0
  const totalPaginas = Math.max(1, Math.ceil(total / POR_PAGINA))

  // Depois de bipar: quando o resultado chega, cai direto no campo de preço.
  useEffect(() => {
    if (!focarPrimeiro || isFetching) return
    setFocarPrimeiro(false)
    if (itens.length === 1 || (itens[0] && itens[0].codigo_barras === busca)) {
      precoRefs.current[itens[0].codigo_barras]?.focus()
    } else if (itens.length === 0) {
      toast.error('Código não encontrado no catálogo')
      buscaRef.current?.select()
    }
  }, [focarPrimeiro, isFetching, itens, busca])

  const onBuscaKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    const valor = buscaDigitada.trim()
    setBusca(valor)
    setPagina(1)
    if (/^\d+$/.test(valor)) setFocarPrimeiro(true)
  }

  const voltarParaBusca = () => {
    buscaRef.current?.focus()
    buscaRef.current?.select()
  }

  const setPreco = (item: ItemCatalogo, campo: 'preco_venda' | 'preco_custo', valor?: number) => {
    setRascunho(r => {
      const atual = r[item.codigo_barras]
      const novo: Rascunho = { ...(atual ?? { nome: item.nome, preco_venda: 0 }), [campo]: valor ?? 0 }
      if (!novo.preco_venda && !novo.preco_custo) {
        const resto = { ...r }
        delete resto[item.codigo_barras]
        return resto
      }
      return { ...r, [item.codigo_barras]: novo }
    })
  }

  const pendentes = useMemo(
    () => Object.entries(rascunho).filter(([, v]) => v.preco_venda > 0),
    [rascunho]
  )

  const payload = () => ({
    itens: pendentes.map(([codigo_barras, v]) => ({
      codigo_barras, preco_venda: v.preco_venda, preco_custo: v.preco_custo || null,
    })),
  })

  const { mutate: revisar, isLoading: revisando } = useMutation(
    () => api.post<ResumoAplicar>('/catalogo-referencia/aplicar?confirmar=false', payload()).then(r => r.data),
    {
      onSuccess: setPrevia,
      onError: (err: any) => { toast.error(mensagemErro(err, 'Não consegui conferir os preços')) },
    }
  )

  const { mutate: confirmar, isLoading: confirmando } = useMutation(
    () => api.post<ResumoAplicar>('/catalogo-referencia/aplicar?confirmar=true', payload()).then(r => r.data),
    {
      onSuccess: (res) => {
        toast.success(`${res.criados} produto(s) cadastrado(s), ${res.atualizados} preço(s) atualizado(s).`)
        const aplicados = new Set(res.detalhes.filter(d => d.status !== 'erro').map(d => d.codigo_barras))
        setRascunho(r => Object.fromEntries(Object.entries(r).filter(([k]) => !aplicados.has(k))))
        setPrevia(null)
        qc.invalidateQueries('produtos')
        qc.invalidateQueries('catalogo-referencia')
      },
      onError: (err: any) => { toast.error(mensagemErro(err, 'Erro ao cadastrar os produtos')) },
    }
  )

  const limparRascunho = () => {
    if (!confirm(`Descartar os ${pendentes.length} preço(s) digitados?`)) return
    setRascunho({})
  }

  const th = 'px-3 py-3 text-xs font-semibold uppercase tracking-wide'

  return (
    <div className="p-6 space-y-5 pb-28" style={{ background: 'var(--clr-bg)' }}>
      {/* Header */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <Link to="/estoque" className="text-xs font-semibold" style={{ color: 'var(--clr-text-muted)' }}>
            ← Voltar ao estoque
          </Link>
          <h1 className="text-xl font-bold mt-1" style={{ color: 'var(--clr-text)' }}>Catálogo de produtos</h1>
          <p className="text-sm mt-0.5 max-w-2xl" style={{ color: 'var(--clr-text-muted)' }}>
            Busque pelo nome ou bipe o código de barras, digite <strong>o seu preço</strong> e cadastre.
            Só entram os produtos em que você colocar preço. O preço de referência é só uma base.
          </p>
        </div>
      </div>

      {/* Filtros */}
      <div className="flex gap-2 items-center flex-wrap">
        <input
          ref={buscaRef}
          autoFocus
          type="text"
          placeholder="Nome ou código de barras (bipe e Enter)"
          value={buscaDigitada}
          onChange={e => setBuscaDigitada(e.target.value)}
          onKeyDown={onBuscaKeyDown}
          className="input w-80"
        />
        <select
          value={categoria}
          onChange={e => { setCategoria(e.target.value); setPagina(1) }}
          className="input w-56"
        >
          <option value="">Todas as categorias</option>
          {categorias.map(c => (
            <option key={c.nome} value={c.nome}>{c.nome} ({c.total})</option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm cursor-pointer select-none" style={{ color: 'var(--clr-text)' }}>
          <input
            type="checkbox"
            checked={ocultarCadastrados}
            onChange={e => { setOcultarCadastrados(e.target.checked); setPagina(1) }}
          />
          Ocultar já cadastrados
        </label>
        <label className="flex items-center gap-2 text-sm cursor-pointer select-none" style={{ color: 'var(--clr-text)' }}>
          <input type="checkbox" checked={mostrarCusto} onChange={e => setMostrarCusto(e.target.checked)} />
          Informar custo
        </label>
        <span className="text-xs ml-auto" style={{ color: 'var(--clr-text-muted)' }}>
          {isFetching ? 'Buscando...' : `${total.toLocaleString('pt-BR')} produto(s)`}
        </span>
      </div>

      {/* Tabela */}
      <div
        className="rounded-2xl overflow-hidden overflow-x-auto"
        style={{ border: '1px solid var(--clr-border)', background: 'var(--clr-surface)' }}
      >
        <table className="w-full text-sm">
          <thead>
            <tr style={{ borderBottom: '1px solid var(--clr-border)', background: 'var(--clr-green-pale)', color: 'var(--clr-text-muted)' }}>
              <th className={`${th} text-left`}>Produto</th>
              <th className={`${th} text-left`}>Categoria</th>
              <th className={`${th} text-center`}>Un.</th>
              <th className={`${th} text-right`}>Referência</th>
              <th className={`${th} text-right`}>Preço atual</th>
              {mostrarCusto && <th className={`${th} text-right`}>Custo</th>}
              <th className={`${th} text-right`}>Seu preço</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr><td colSpan={7} className="px-4 py-10 text-center" style={{ color: 'var(--clr-text-muted)' }}>Carregando catálogo...</td></tr>
            )}
            {!isLoading && itens.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-10 text-center" style={{ color: 'var(--clr-text-muted)' }}>Nenhum produto encontrado.</td></tr>
            )}
            {itens.map((item, i) => {
              const r = rascunho[item.codigo_barras]
              const comPreco = !!r?.preco_venda
              return (
                <tr
                  key={item.codigo_barras}
                  style={{
                    borderBottom: '1px solid var(--clr-border)',
                    background: comPreco ? 'var(--clr-green-pale)' : i % 2 === 0 ? 'var(--clr-surface)' : 'var(--clr-bg)',
                  }}
                >
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-3">
                      {item.imagem_url ? (
                        <img src={item.imagem_url} alt="" loading="lazy" className="w-10 h-10 rounded-lg object-contain bg-white shrink-0" style={{ border: '1px solid var(--clr-border)' }} />
                      ) : (
                        <div className="w-10 h-10 rounded-lg shrink-0" style={{ background: 'var(--clr-bg)', border: '1px solid var(--clr-border)' }} />
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold" style={{ color: 'var(--clr-text)' }}>{item.nome}</div>
                        <div className="text-xs font-mono" style={{ color: 'var(--clr-text-muted)' }}>
                          {item.codigo_barras}
                          {item.ja_cadastrado && (
                            <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-sans font-bold" style={{ background: '#dbeafe', color: '#1d4ed8' }}>
                              JÁ CADASTRADO
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-xs" style={{ color: 'var(--clr-text-muted)' }}>{item.categoria}</td>
                  <td className="px-3 py-2 text-center text-xs uppercase" style={{ color: 'var(--clr-text-muted)' }}>{item.unidade_medida}</td>
                  <td className="px-3 py-2 text-right text-xs" style={{ color: 'var(--clr-text-muted)' }}>
                    {item.preco_referencia != null ? formatBRL(item.preco_referencia) : '—'}
                  </td>
                  <td className="px-3 py-2 text-right" style={{ color: 'var(--clr-text)' }}>
                    {item.ja_cadastrado && item.preco_atual != null ? formatBRL(item.preco_atual) : '—'}
                  </td>
                  {mostrarCusto && (
                    <td className="px-3 py-2 text-right">
                      <PrecoInput
                        valor={r?.preco_custo}
                        onChange={v => setPreco(item, 'preco_custo', v)}
                        onEnter={() => precoRefs.current[item.codigo_barras]?.focus()}
                      />
                    </td>
                  )}
                  <td className="px-3 py-2 text-right">
                    <PrecoInput
                      valor={r?.preco_venda}
                      destaque={comPreco}
                      inputRef={el => { precoRefs.current[item.codigo_barras] = el }}
                      onChange={v => setPreco(item, 'preco_venda', v)}
                      onEnter={voltarParaBusca}
                    />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Paginação */}
      {totalPaginas > 1 && (
        <div className="flex items-center justify-center gap-3 text-sm" style={{ color: 'var(--clr-text)' }}>
          <button
            onClick={() => setPagina(p => Math.max(1, p - 1))}
            disabled={pagina <= 1}
            className="px-3 py-1.5 rounded-lg border disabled:opacity-40"
            style={{ borderColor: 'var(--clr-border)' }}
          >
            ← Anterior
          </button>
          <span>Página {pagina} de {totalPaginas}</span>
          <button
            onClick={() => setPagina(p => Math.min(totalPaginas, p + 1))}
            disabled={pagina >= totalPaginas}
            className="px-3 py-1.5 rounded-lg border disabled:opacity-40"
            style={{ borderColor: 'var(--clr-border)' }}
          >
            Próxima →
          </button>
        </div>
      )}

      {/* Rodapé fixo com os pendentes */}
      {pendentes.length > 0 && (
        <div
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-4 px-5 py-3 rounded-2xl shadow-2xl"
          style={{ background: 'var(--clr-surface)', border: '1px solid var(--clr-border)' }}
        >
          <span className="text-sm font-semibold" style={{ color: 'var(--clr-text)' }}>
            {pendentes.length} produto{pendentes.length !== 1 ? 's' : ''} com preço
          </span>
          <button onClick={limparRascunho} className="text-xs font-semibold" style={{ color: 'var(--clr-danger)' }}>
            Descartar
          </button>
          <button
            onClick={() => revisar()}
            disabled={revisando}
            className="px-4 py-2 rounded-xl text-sm font-semibold text-white disabled:opacity-50"
            style={{ background: 'var(--clr-primary)' }}
          >
            {revisando ? 'Conferindo...' : 'Revisar e cadastrar'}
          </button>
        </div>
      )}

      {/* Prévia */}
      {previa && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(15,30,15,0.6)', backdropFilter: 'blur(4px)' }}>
          <div className="bg-white w-full max-w-2xl rounded-2xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh]" style={{ border: '1px solid var(--clr-border)' }}>
            <div className="px-6 py-4" style={{ borderBottom: '1px solid var(--clr-border)' }}>
              <h2 className="font-bold text-base" style={{ color: 'var(--clr-text)' }}>Conferir antes de cadastrar</h2>
            </div>
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl p-3 text-center" style={{ border: '1px solid var(--clr-border)' }}>
                  <p className="text-lg font-bold" style={{ color: '#16a34a' }}>{previa.criados}</p>
                  <p className="text-xs" style={{ color: 'var(--clr-text-muted)' }}>Produtos novos</p>
                </div>
                <div className="rounded-xl p-3 text-center" style={{ border: '1px solid var(--clr-border)' }}>
                  <p className="text-lg font-bold" style={{ color: 'var(--clr-primary)' }}>{previa.atualizados}</p>
                  <p className="text-xs" style={{ color: 'var(--clr-text-muted)' }}>Preços atualizados</p>
                </div>
                <div className="rounded-xl p-3 text-center" style={{ border: '1px solid var(--clr-border)' }}>
                  <p className="text-lg font-bold" style={{ color: previa.com_erro > 0 ? '#dc2626' : 'var(--clr-text-muted)' }}>{previa.com_erro}</p>
                  <p className="text-xs" style={{ color: 'var(--clr-text-muted)' }}>Com erro (ignorados)</p>
                </div>
              </div>

              {previa.categorias_criadas.length > 0 && (
                <p className="text-xs" style={{ color: 'var(--clr-text-muted)' }}>
                  Categorias novas que serão criadas: <strong>{previa.categorias_criadas.join(', ')}</strong>
                </p>
              )}
              <p className="text-xs" style={{ color: 'var(--clr-text-muted)' }}>
                Produtos novos entram com estoque 0. A quantidade em estoque dos que já existem não é alterada.
              </p>

              <div className="rounded-xl overflow-hidden" style={{ border: '1px solid var(--clr-border)' }}>
                <div className="max-h-72 overflow-y-auto">
                  {previa.detalhes.map(d => (
                    <div key={d.codigo_barras} className="flex items-center justify-between gap-3 px-3 py-2 text-xs" style={{ borderTop: '1px solid var(--clr-border)' }}>
                      <div className="min-w-0">
                        <span className="font-semibold" style={{ color: 'var(--clr-text)' }}>{d.nome}</span>
                        {d.mensagem && <span className="ml-2" style={{ color: '#dc2626' }}>{d.mensagem}</span>}
                      </div>
                      <div className="shrink-0 text-right">
                        {d.status === 'criado' && <span style={{ color: '#16a34a' }}>novo · {formatBRL(d.preco_novo ?? 0)}</span>}
                        {d.status === 'atualizado' && (
                          <span style={{ color: 'var(--clr-primary)' }}>
                            {formatBRL(d.preco_anterior ?? 0)} → {formatBRL(d.preco_novo ?? 0)}
                          </span>
                        )}
                        {d.status === 'erro' && <span style={{ color: '#dc2626' }}>erro</span>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex gap-2 justify-end px-6 py-4" style={{ borderTop: '1px solid var(--clr-border)' }}>
              <button
                onClick={() => setPrevia(null)}
                className="px-4 py-2 rounded-xl text-sm font-semibold border hover:bg-gray-50"
                style={{ borderColor: 'var(--clr-border)', color: 'var(--clr-text)' }}
              >
                Voltar e editar
              </button>
              <button
                onClick={() => confirmar()}
                disabled={confirmando || (previa.criados === 0 && previa.atualizados === 0)}
                className="px-4 py-2 rounded-xl text-sm font-semibold text-white disabled:opacity-50"
                style={{ background: 'var(--clr-primary)' }}
              >
                {confirmando ? 'Cadastrando...' : `Confirmar (${previa.criados + previa.atualizados})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
