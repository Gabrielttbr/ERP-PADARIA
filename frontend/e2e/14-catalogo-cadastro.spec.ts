import { test, expect } from '@playwright/test'

/** Código bipado que não está no catálogo: a tela oferece cadastrar e abre o formulário. */
test('código fora do catálogo abre cadastro e salva', async ({ page }) => {
  await page.goto('/estoque/catalogo')
  const busca = page.getByPlaceholder('Nome ou código de barras (bipe e Enter)')
  await busca.fill('7899999000017')
  await busca.press('Enter')
  await expect(page.getByText('Cadastrar este produto no estoque')).toBeVisible()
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
  await busca.fill('7899999000017')
  await busca.press('Enter')
  await page.getByText('Cadastrar este produto no estoque').click()
  await dialog.getByLabel('Nome do produto *').fill('Outro')
  await dialog.getByLabel('Preço de venda *').click()
  await page.keyboard.type('100')
  await dialog.getByRole('button', { name: 'Cadastrar produto' }).click()
  await expect(page.getByText(/Código de barras já cadastrado/)).toBeVisible()
})
