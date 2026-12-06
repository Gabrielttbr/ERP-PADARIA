import { test, expect } from '@playwright/test'

/** Código bipado que não está no catálogo: a tela oferece cadastrar e abre o formulário. */
test('código fora do catálogo abre cadastro e salva', async ({ page }) => {
  await page.goto('/estoque/catalogo')
  const busca = page.getByPlaceholder('Nome ou código de barras (bipe e Enter)')
  await busca.fill('7899999000017')
  await busca.press('Enter')
  await expect(page.getByText('Produto não encontrado na base', { exact: true })).toBeVisible()
  await busca.press('Enter')
  const dialog = page.getByRole('dialog', { name: 'Cadastrar produto' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('7899999000017')).toBeVisible()
  await expect(dialog.getByLabel('Nome do produto *')).toBeFocused()
  await dialog.getByLabel('Nome do produto *').fill('Produto E2E Catalogo')
  await dialog.getByLabel('Preço de venda *').click()
  await page.keyboard.type('1290')
  await expect(dialog.getByLabel('Preço de venda *')).toHaveValue(/12,90/)
  await page.keyboard.press('Enter')
  await expect(page.getByText('Produto E2E Catalogo cadastrado')).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(busca).toHaveValue('')
  await expect(busca).toBeFocused()

  // já cadastrado: abrir de novo e salvar dá o erro de duplicado
  // sem Enter: o banner aparece sozinho depois da digitação (Enter com o banner já na tela abriria o cadastro direto)
  await busca.fill('7899999000017')
  await page.getByText('Cadastrar produto manualmente').click()
  await dialog.getByLabel('Nome do produto *').fill('Outro')
  await dialog.getByLabel('Preço de venda *').click()
  await page.keyboard.type('100')
  await dialog.getByRole('button', { name: 'Cadastrar produto' }).click()
  await expect(page.getByText(/Código de barras já cadastrado/)).toBeVisible()
})

/** Código que não existe, mas é começo de outros códigos do catálogo: o botão aparece mesmo com resultados. */
test('código inexistente com resultados parecidos ainda oferece cadastrar', async ({ page }) => {
  // O banco de teste não tem catálogo: simula a busca por prefixo devolvendo outro código.
  await page.route('**/api/catalogo-referencia?*', route => route.fulfill({
    json: {
      itens: [{
        codigo_barras: '7891000100103', nome: 'Leite Condensado Teste', categoria: 'Mercearia',
        categoria_principal: 'Mercearia', unidade_medida: 'un', preco_referencia: 7.99,
        imagem_url: null, produto_id: null, preco_atual: null, ja_cadastrado: false,
      }],
      total: 1, pagina: 1, por_pagina: 50,
    },
  }))
  await page.goto('/estoque/catalogo')
  const busca = page.getByPlaceholder('Nome ou código de barras (bipe e Enter)')
  await busca.fill('7891000')
  await busca.press('Enter')
  await expect(page.getByText('Leite Condensado Teste')).toBeVisible()
  await expect(page.getByText('Produto não encontrado na base', { exact: true })).toBeVisible()
  // o preço do produto parecido NÃO recebe o foco: o código exato não existe
  await expect(busca).toBeFocused()
  await page.getByText('Cadastrar produto manualmente').click()
  const dialog = page.getByRole('dialog', { name: 'Cadastrar produto' })
  await expect(dialog.getByText('7891000', { exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
})
