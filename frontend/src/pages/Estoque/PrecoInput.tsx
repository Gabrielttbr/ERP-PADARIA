import { formatBRL } from '@/utils/currency'

/** Campo de preço no estilo do resto do sistema: digita só números, entra pelos centavos. */
export default function PrecoInput({
  valor, onChange, onEnter, inputRef, placeholder = 'R$ 0,00', destaque = false, className = 'w-28', id,
}: {
  valor?: number
  onChange: (v?: number) => void
  onEnter?: () => void
  inputRef?: (el: HTMLInputElement | null) => void
  placeholder?: string
  destaque?: boolean
  className?: string
  id?: string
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
      id={id}
      className={`input ${className} text-right font-mono text-sm`}
      style={destaque ? { borderColor: 'var(--clr-green)', background: 'var(--clr-green-pale)', fontWeight: 600 } : undefined}
    />
  )
}
