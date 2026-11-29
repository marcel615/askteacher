import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

const title = 'Ask-Teacher verification post'
const content = 'Synthetic content for the isolated verification run.'
const password = () => `Verify-${randomBytes(18).toString('hex')}-1!`
const writer = { email: 'writer@example.test', nickname: 'verify-writer', password: password() }
const reader = { email: 'reader@example.test', nickname: 'verify-reader', password: password() }

function check(condition, message) {
  if (!condition) throw new Error(message)
}

function status(response, expected, observe, method = response.request().method()) {
  observe({ method, path: new URL(response.url()).pathname, status: response.status(), expected })
  check(response.status() === expected, 'Unexpected HTTP status')
}

function responseFor(page, api, method, path) {
  return page.waitForResponse(response =>
    response.url() === api + path && response.request().method() === method)
}

export async function verifyScenario({ browser, api, web, evidenceDir, sql, step, observe }) {
  const author = await browser.newContext()
  const visitor = await browser.newContext({ extraHTTPHeaders: { Origin: web } })
  const page = await author.newPage()
  page.setDefaultTimeout(12_000)
  const loginButton = page.locator('form').getByRole('button', { name: '로그인', exact: true })

  await step('API signup', async () => {
    for (const account of [writer, reader]) {
      status(await visitor.request.post(api + '/auth/signup', { data: account }), 201, observe, 'POST')
    }
  })

  await step('Protected browser route redirects to login', async () => {
    await page.goto(web + '/posts/create')
    await page.waitForURL(web + '/login')
    await loginButton.waitFor()
  })

  await step('Browser login', async () => {
    await page.getByLabel('이메일').fill(writer.email)
    await page.getByLabel('비밀번호').fill(writer.password)
    const [login] = await Promise.all([
      responseFor(page, api, 'POST', '/auth/login'),
      loginButton.click(),
    ])
    status(login, 200, observe)
    await page.waitForURL(web + '/posts')
    const cookies = await author.cookies()
    check(cookies.some(cookie => cookie.name === 'refreshToken' && cookie.httpOnly), 'Missing HttpOnly refresh cookie')
  })

  let id
  await step('Browser create and read', async () => {
    await page.goto(web + '/posts/create')
    await page.locator('select[name="categoryId"] option').nth(1).waitFor({ state: 'attached' })
    await page.locator('select[name="categoryId"]').selectOption({ index: 1 })
    await page.locator('input[name="title"]').fill(title)
    await page.locator('textarea[name="content"]').fill(content)
    const [created] = await Promise.all([
      responseFor(page, api, 'POST', '/posts'),
      page.getByRole('button', { name: '작성', exact: true }).click(),
    ])
    status(created, 201, observe)
    id = (await created.json()).postId
    check(Number.isSafeInteger(id) && id > 0, 'Invalid post ID')
    await page.getByRole('link', { name: title }).click()
    await page.getByRole('heading', { name: title }).waitFor()
    await page.getByText(content, { exact: true }).waitFor()
    await page.getByRole('button', { name: '삭제', exact: true }).waitFor()
    await page.getByRole('heading', { name: title }).screenshot({ path: join(evidenceDir, 'post-heading.png') })
  })

  await step('Anonymous and non-author deletion rejected', async () => {
    const path = api + '/posts/' + id
    status(await visitor.request.delete(path), 401, observe, 'DELETE')
    const csrfResponse = await visitor.request.get(api + '/auth/csrf')
    status(csrfResponse, 200, observe, 'GET')
    const { token } = await csrfResponse.json()
    const login = await visitor.request.post(api + '/auth/login', {
      headers: { 'X-XSRF-TOKEN': token },
      data: { email: reader.email, password: reader.password },
    })
    status(login, 200, observe, 'POST')
    const { accessToken } = await login.json()
    check(typeof accessToken === 'string' && accessToken.length > 0, 'Missing access token')
    const headers = { Authorization: 'Bearer ' + accessToken }
    const before = await visitor.request.get(path, { headers })
    status(before, 200, observe, 'GET')
    check((await before.json()).isAuthor === false, 'Reader must be authenticated as a non-author')
    status(await visitor.request.delete(path, { headers }), 403, observe, 'DELETE')
    const after = await visitor.request.get(path, { headers })
    status(after, 200, observe, 'GET')
    const post = await after.json()
    check(post.postId === id && post.title === title && post.content === content, 'Post changed after denied deletion')
  })

  const storedPost = () => sql(`
    SELECT p.deleted FROM posts p JOIN users u ON u.id = p.user_id
    WHERE p.id = ${id} AND u.nickname = 'verify-writer'
    AND p.title = '${title}' AND p.content = '${content}';
  `)
  await step('PostgreSQL persisted post and owner', () => {
    const row = storedPost()
    check(row === 'f', 'Expected one unchanged PostgreSQL row owned by the writer')
    observe({ postId: id, persistedRows: 1, deleted: false })
  })

  await step('Browser author deletion and persisted result', async () => {
    page.once('dialog', dialog => dialog.accept())
    const [deleted] = await Promise.all([
      responseFor(page, api, 'DELETE', '/posts/' + id),
      page.getByRole('button', { name: '삭제', exact: true }).click(),
    ])
    status(deleted, 204, observe)
    await page.waitForURL(web + '/posts')
    status(await visitor.request.get(api + '/posts/' + id), 404, observe, 'GET')
    check(storedPost() === 't', 'Expected PostgreSQL to retain the soft-deleted row')
    observe({ postId: id, persistedRows: 1, deleted: true })
  })
}
