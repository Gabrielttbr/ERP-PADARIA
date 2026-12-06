import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import { Link } from 'react-router-dom'
import toast from 'react-hot-toast'
import { api } from '@/config/api'
import { formatBRL } from '@/utils/currency'
import { mensagemErro } from '@/utils/erro'
import CadastroProdutoModal from './CadastroProdutoModal'
import PrecoInput from './PrecoInput'

/**
 * Catálogo de referência (Hirota + demais redes): o cliente busca/bipa um produto, digita o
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

interface Rascunho { preco_venda: number; preco_custo?: number; estoque?: number; nome: string }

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
/** Máximo de produtos por carrinho (o backend recusa acima disso). */
const LIMITE_CARRINHO = 100
/** Estoque padrão de produto novo: o cliente não controla estoque desses itens. */
const ESTOQUE_PADRAO = 999999
const POR_PAGINA = 50
/** Busca só com dígitos (6+) é tratada como código de barras. */
const pareceCodigoBarras = (v: string) => /^\d{6,50}$/.test(v)

function carregarRascunho(): Record<string, Rascunho> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
  } catch {
    return {}
  }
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
  const [codigoParaCadastrar, setCodigoParaCadastrar] = useState<string | null>(null)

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
  // Bipou um código que não existe no catálogo: oferece cadastrar o produto.
  // A busca por número também traz códigos que só COMEÇAM com o digitado, então
  // o que importa é não haver o código exato na lista (não a lista vazia).
  const temCodigoExato = itens.some(i => i.codigo_barras === busca)
  const codigoNaoEncontrado =
    !isLoading && !isFetching && !temCodigoExato && !categoria && !ocultarCadastrados && pareceCodigoBarras(busca)
      ? busca
      : null

  // Depois de bipar: quando o resultado chega, cai direto no campo de preço.
  useEffect(() => {
    if (!focarPrimeiro || isFetching) return
    setFocarPrimeiro(false)
    const exato = itens.find(i => i.codigo_barras === busca)
    if (exato) {
      precoRefs.current[exato.codigo_barras]?.focus()
    } else if (pareceCodigoBarras(busca) && !categoria && !ocultarCadastrados) {
      toast('Produto não encontrado na base. Aperte Enter de novo para cadastrar.', { id: 'nao-encontrado', icon: '📦' })
      buscaRef.current?.select()
    } else if (itens.length === 1) {
      precoRefs.current[itens[0].codigo_barras]?.focus()
    }
  }, [focarPrimeiro, isFetching, itens, busca, categoria, ocultarCadastrados])

  const onBuscaKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    const valor = buscaDigitada.trim()
    // Segundo Enter no mesmo código não encontrado: abre o cadastro.
    if (valor && valor === codigoNaoEncontrado) {
      setCodigoParaCadastrar(valor)
      return
    }
    setBusca(valor)
    setPagina(1)
    if (/^\d+$/.test(valor)) setFocarPrimeiro(true)
  }

  /** Enter no preço: o produto vai pro carrinho e a busca é limpa para o próximo. */
  const adicionarAoCarrinho = (item: ItemCatalogo) => {
    if (!(rascunho[item.codigo_barras]?.preco_venda > 0)) {
      toast.error('Digite o seu preço antes de adicionar.', { id: 'sem-preco' })
      return
    }
    toast.success(`${item.nome} no carrinho (${noCarrinho(rascunho)}/${LIMITE_CARRINHO})`, { id: 'add-carrinho', duration: 1500 })
    setBuscaDigitada('')
    setBusca('')
    setPagina(1)
    buscaRef.current?.focus()
  }

  const noCarrinho = (r: Record<string, Rascunho>) => Object.values(r).filter(v => v.preco_venda > 0).length

  const setCampo = (item: ItemCatalogo, campo: 'preco_venda' | 'preco_custo' | 'estoque', valor?: number) => {
    const atual = rascunho[item.codigo_barras]
    const entrandoNoCarrinho = campo === 'preco_venda' && !!valor && !(atual?.preco_venda > 0)
    if (entrandoNoCarrinho && noCarrinho(rascunho) >= LIMITE_CARRINHO) {
      toast.error(
        `O carrinho já tem ${LIMITE_CARRINHO} produtos (o máximo). Cadastre esses primeiro em "Revisar e cadastrar" e depois continue.`,
        { id: 'limite-carrinho', duration: 6000 }
      )
      return
    }
    setRascunho(r => {
      const atual = r[item.codigo_barras]
      const novo: Rascunho = { ...(atual ?? { nome: item.nome, preco_venda: 0 }), [campo]: valor }
      if (!novo.preco_venda) novo.preco_venda = 0
      if (!novo.preco_venda && !novo.preco_custo && novo.estoque === undefined) {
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
      estoque: v.estoque ?? ESTOQUE_PADRAO,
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

  const fecharCadastro = () => {
    setCodigoParaCadastrar(null)
    setBuscaDigitada('')
    setBusca('')
    setPagina(1)
    setTimeout(() => buscaRef.current?.focus(), 0)
  }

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
            Busque pelo nome ou bipe o código de barras, digite <strong>o seu preço</strong> e aperte Enter para pôr no carrinho (até {LIMITE_CARRINHO} por vez).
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
              <th className={`${th} text-right`}>Estoque</th>
              <th className={`${th} text-right`}>Seu preço</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr><td colSpan={9} className="px-4 py-10 text-center" style={{ color: 'var(--clr-text-muted)' }}>Carregando catálogo...</td></tr>
            )}
            {!isLoading && itens.length === 0 && !codigoNaoEncontrado && (
              <tr><td colSpan={9} className="px-4 py-10 text-center" style={{ color: 'var(--clr-text-muted)' }}>Nenhum produto encontrado.</td></tr>
            )}
            {codigoNaoEncontrado && (
              <tr>
                <td colSpan={9} className="p-3">
                  <button
                    type="button"
                    onClick={() => setCodigoParaCadastrar(codigoNaoEncontrado)}
                    className="w-full flex items-center gap-4 px-4 py-4 rounded-xl text-left transition hover:shadow-md"
                    style={{ border: '2px dashed var(--clr-primary)', background: 'var(--clr-green-pale)' }}
                  >
                    <span className="w-12 h-12 rounded-xl flex items-center justify-center text-2xl shrink-0 bg-white" style={{ border: '1px solid var(--clr-border)' }}>📦</span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold" style={{ color: 'var(--clr-text)' }}>
                        Produto não encontrado na base
                      </span>
                      <span className="block text-xs mt-0.5" style={{ color: 'var(--clr-text-muted)' }}>
                        O código <span className="font-mono font-semibold">{codigoNaoEncontrado}</span> não está no catálogo.
                        Clique aqui (ou aperte Enter de novo) para cadastrar com o código já preenchido.
                      </span>
                    </span>
                    <span className="shrink-0 px-3 py-2 rounded-lg text-sm font-semibold text-white" style={{ background: 'var(--clr-primary)' }}>
                      Cadastrar produto manualmente
                    </span>
                  </button>
                </td>
              </tr>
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
                        onChange={v => setCampo(item, 'preco_custo', v)}
                        onEnter={() => precoRefs.current[item.codigo_barras]?.focus()}
                      />
                    </td>
                  )}
                  <td className="px-3 py-2 text-right">
                    {item.ja_cadastrado ? (
                      <span className="text-xs" style={{ color: 'var(--clr-text-muted)' }} title="O estoque de produto já cadastrado não é alterado por aqui">
                        mantém
                      </span>
                    ) : (
                      <input
                        type="number"
                        min={0}
                        max={9999999}
                        step={item.unidade_medida === 'un' ? 1 : 0.001}
                        value={r?.estoque ?? ESTOQUE_PADRAO}
                        onChange={e => setCampo(item, 'estoque', e.target.value === '' ? 0 : Math.max(0, Number(e.target.value)))}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); precoRefs.current[item.codigo_barras]?.focus() } }}
                        className="input w-28 text-right font-mono text-sm"
                        title="Padrão 999999 (sem controle de estoque). Altere se quiser."
                      />
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <PrecoInput
                      valor={r?.preco_venda}
                      destaque={comPreco}
                      inputRef={el => { precoRefs.current[item.codigo_barras] = el }}
                      onChange={v => setCampo(item, 'preco_venda', v)}
                      onEnter={() => adicionarAoCarrinho(item)}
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
            {pendentes.length}/{LIMITE_CARRINHO} no carrinho
            {pendentes.length >= LIMITE_CARRINHO && (
              <span className="ml-2 text-xs font-semibold" style={{ color: 'var(--clr-danger)' }}>limite atingido</span>
            )}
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

      {codigoParaCadastrar && (
        <CadastroProdutoModal
          codigo={codigoParaCadastrar}
          onFechar={fecharCadastro}
          onCadastrado={(nome) => {
            toast.success(`${nome} cadastrado`)
            qc.invalidateQueries('produtos')
            fecharCadastro()
          }}
        />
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
                Produtos novos entram com o estoque informado (padrão 999999). A quantidade em estoque dos que já existem não é alterada.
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
