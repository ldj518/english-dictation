/**
 * GET /api/paper-file?key=papers/p1/2026-10-01/p_xxx.jpg&studentId=p1
 * 从 R2 取纸质卷照片原图（家长后台 / 判分页回看用）。
 *
 * 三道口子（v9 收紧）：
 *  1. key 必须以 papers/ 开头，且必须落在 papers/{studentId}/ 下——不带 studentId 一律拒。
 *     原来只查前缀，等于「知道 key 就能拿」，而 key 会出现在浏览器历史、分享截图里。
 *  2. 不返回 `Access-Control-Allow-Origin: *`：别的站不能拿 JS 把他家的照片读走。
 *  3. Cache-Control 改 no-store：别把孩子的作业本留在中间代理上。
 *
 * 说明：照片地址仍然是一个「知道就能看」的 bearer URL（key 里带随机 uid，猜不到），
 * 没有做签名。要做签名得有一个服务端密钥，Pages 目前没配，硬造一个写死在代码里
 * 等于自欺欺人。真需要更强的口子，走 PIN 或换成带过期时间的签名 URL。
 */
import { type Env, fail, preflight } from './_utils'

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  try {
    if (!env.BUCKET) return fail('未绑定 R2 桶（BUCKET）', 500)
    const url = new URL(request.url)
    const key = url.searchParams.get('key') || ''
    const studentId = (url.searchParams.get('studentId') || '').trim()

    if (!studentId) return fail('缺少 studentId', 400)
    if (!key.startsWith(`papers/${studentId}/`) || key.includes('..')) return fail('非法 key', 400)

    const obj = await env.BUCKET.get(key)
    if (!obj) return fail('照片不存在', 404)

    const headers = new Headers()
    obj.writeHttpMetadata(headers)
    headers.set('Content-Type', obj.httpMetadata?.contentType || 'image/jpeg')
    headers.set('Cache-Control', 'private, no-store')
    headers.set('X-Content-Type-Options', 'nosniff')
    return new Response(obj.body, { headers })
  } catch (e) {
    return fail('读取照片失败: ' + (e as Error).message, 500)
  }
}

export const onRequestOptions: PagesFunction = async () => preflight()
