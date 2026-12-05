import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery } from 'react-query'
import toast from 'react-hot-toast'
import { api } from '@/config/api'
import { mensagemErro } from '@/utils/erro'
import PrecoInput from './PrecoInput'

/**
 * Cadastro rápido de um produto cujo código de barras não está no catálogo:
 * abre já com o código preenchido, o cliente digita nome e preço e salva.
 * Usa o mesmo POST /produtos da tela de Estoque.
 */

interface Categoria { id: number; nome: string; parent_id?: number | null }

const UNIDADES: [string, string][] = [
  ['un', 'Unidade'], ['kg', 'Quilo (kg)'], ['g', 'Grama (g)'],
  ['l', 'Litro (l)'], ['ml', 'Mililitro (ml)'], ['pct', 'Pacote'],
]
/** Mesmo padrão do catálogo: sem controle de estoque. */
const ESTOQUE_PADRAO = 999999

export default function CadastroProdutoModal({
  codigo, onFechar, onCadastrado,
}: {
  codigo: string
  onFechar: () => void
  onCadastrado: (nome: string) => void
}) {
  const nomeRef = useRef<HTMLInputElement>(null)
  const [nome, setNome] = useState('')
  const [precoVenda, setPrecoVenda] = useState<number | undefined>()
  const [precoCusto, setPrecoCusto] = useState<number | undefined>()
  const [unidade, setUnidade] = useState('un')
  const [estoque, setEstoque] = useState(String(ESTOQUE_PADRAO))
  const [categoriaId, setCategoriaId] = useState('')

  const { data: categorias = [] } = useQuery(
    'produtos-categorias',
    () => api.get<Categoria[]>('/produtos/categorias/all').then(r => r.data),
    { staleTime: 60_000 }
  )

  // "Pai › Filho" para subcategorias, em ordem alfabética.
  const opcoes = useMemo(() => {
    const porId = new Map(categorias.map(c => [c.id, c]))
    return categorias
      .map(c => {
        const pai = c.parent_id ? porId.get(c.parent_id) : undefined
        return { id: c.id, nome: pai ? `${pai.nome} › ${c.nome}` : c.nome }
      })
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  }, [categorias])

  // Pré-seleciona "Outros" (ou a primeira) quando as categorias chegam.
  useEffect(() => {
    if (categoriaId || opcoes.length === 0) return
    const outros = opcoes.find(o => o.nome.toLowerCase() === 'outros')
    setCategoriaId(String((outros ?? opcoes[0]).id))
  }, [opcoes, categoriaId])

  useEffect(() => { nomeRef.current?.focus() }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onFechar() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onFechar])

  const { mutate: salvar, isLoading: salvando } = useMutation(
    () => api.post<{ nome: string }>('/produtos', {
      codigo_barras: codigo,
      nome: nome.trim(),
      categoria_id: Number(categoriaId),
      unidade_medida: unidade,
      preco_venda: precoVenda,
      preco_custo: precoCusto ?? 0,
      estoque_atual: estoque.trim() === '' ? ESTOQUE_PADRAO : Number(estoque.replace(',', '.')),
    }).then(r => r.data),
    {
      onSuccess: (p) => onCadastrado(p.nome),
      onError: (err: any) => { toast.error(mensagemErro(err, 'Não consegui cadastrar o produto')) },
    }
  )

  const enviar = () => {
    if (!nome.trim()) { toast.error('Informe o nome do produto.'); nomeRef.current?.focus(); return }
    if (!(precoVenda && precoVenda > 0)) { toast.error('Informe o preço de venda.'); return }
    if (!categoriaId) { toast.error('Escolha uma categoria.'); return }
    const est = Number(estoque.replace(',', '.') || ESTOQUE_PADRAO)
    if (!(est >= 0 && est <= 9999999)) { toast.error('Estoque deve estar entre 0 e 9.999.999.'); return }
    salvar()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ background: 'rgba(15,30,15,0.6)', backdropFilter: 'blur(4px)' }}
      onClick={onFechar}
    >
      <form
        className="bg-white w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl"
        style={{ border: '1px solid var(--clr-border)' }}
        onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); enviar() }}
        role="dialog"
        aria-label="Cadastrar produto"
      >
        <div className="px-6 py-4 flex items-center justify-between" style={{ borderBottom: '1px solid var(--clr-border)' }}>
          <div>
            <h2 className="font-bold text-base" style={{ color: 'var(--clr-text)' }}>Cadastrar produto</h2>
            <p className="text-xs mt-0.5" style={{ color: 'var(--clr-text-muted)' }}>
              Código de barras <span className="font-mono font-semibold">{codigo}</span> (não está no catálogo)
            </p>
          </div>
          <button type="button" onClick={onFechar} className="text-xl leading-none px-2" style={{ color: 'var(--clr-text-muted)' }} aria-label="Fechar">×</button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <div>
            <label className="label" htmlFor="cp-nome">Nome do produto *</label>
            <input
              id="cp-nome"
              ref={nomeRef}
              className="input w-full"
              value={nome}
              maxLength={150}
              placeholder="Ex.: Refrigerante Cola 2L"
              onChange={e => setNome(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="cp-preco">Preço de venda *</label>
              <PrecoInput id="cp-preco" className="w-full" valor={precoVenda} onChange={setPrecoVenda} onEnter={enviar} destaque={!!precoVenda} />
            </div>
            <div>
              <label className="label" htmlFor="cp-custo">Custo (opcional)</label>
              <PrecoInput id="cp-custo" className="w-full" valor={precoCusto} onChange={setPrecoCusto} onEnter={enviar} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="cp-unidade">Vendido por</label>
              <select id="cp-unidade" className="input w-full" value={unidade} onChange={e => setUnidade(e.target.value)}>
                {UNIDADES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="cp-estoque">Estoque</label>
              <input
                id="cp-estoque"
                className="input w-full text-right font-mono"
                inputMode="decimal"
                value={estoque}
                title="Padrão 999999 (sem controle de estoque). Altere se quiser."
                onChange={e => setEstoque(e.target.value.replace(/[^\d.,]/g, ''))}
              />
            </div>
          </div>

          <div>
            <label className="label" htmlFor="cp-categoria">Categoria *</label>
            <select id="cp-categoria" className="input w-full" value={categoriaId} onChange={e => setCategoriaId(e.target.value)}>
              {opcoes.length === 0 && <option value="">Nenhuma categoria cadastrada</option>}
              {opcoes.map(o => <option key={o.id} value={o.id}>{o.nome}</option>)}
            </select>
          </div>
        </div>

        <div className="flex gap-2 justify-end px-6 py-4" style={{ borderTop: '1px solid var(--clr-border)' }}>
          <button
            type="button"
            onClick={onFechar}
            className="px-4 py-2 rounded-xl text-sm font-semibold border hover:bg-gray-50"
            style={{ borderColor: 'var(--clr-border)', color: 'var(--clr-text)' }}
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={salvando}
            className="px-4 py-2 rounded-xl text-sm font-semibold text-white disabled:opacity-50"
            style={{ background: 'var(--clr-primary)' }}
          >
            {salvando ? 'Salvando...' : 'Cadastrar produto'}
          </button>
        </div>
      </form>
    </div>
  )
}
