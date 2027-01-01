import { useEffect, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { onlineEvents } from '../hooks/useOnlinePlayback'
import { scrobbleAccount, type Account } from '../services/networkSettings'

const sessionOnlyCredentials = isTauri() && !/Windows/i.test(globalThis.navigator?.userAgent ?? '')

export function ScrobbleAccount({ service }: { service: string }) {
  const [account, setAccount] = useState<Account>()
  const [key, setKey] = useState('')
  const [secret, setSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    void scrobbleAccount(service, 'status').then(result => {
      if (live) setAccount(result)
    }, reason => { if (live) setError(String(reason)) })
    return () => { live = false }
  }, [service])

  async function run(action: string) {
    setBusy(true)
    setError('')
    try {
      const next = await scrobbleAccount(service, action, key.trim(), secret.trim())
      setAccount(next)
      if (action !== 'register') {
        setSecret('')
        setKey('')
      }
      onlineEvents.dispatchEvent(new Event('account'))
    } catch (reason) {
      setError(String(reason))
    } finally {
      setBusy(false)
    }
  }

  const needsKeys = service === 'Last.fm'
  return <section className="scrobble-account" aria-label={service + ' 账户'} aria-busy={busy}>
    {account?.name ? <>
      <small>已连接 {account.name}</small>
      {sessionOnlyCredentials && <small>当前平台仅在本次运行会话内保留授权，重启后需重新连接。</small>}
      <button disabled={busy} onClick={() => void run('disconnect')}>断开账户</button>
    </> : account?.pending ? <>
      <small>请先在浏览器中允许 {service} 访问账户，再返回此处完成授权。</small>
      <div role="group" aria-label="授权操作">
        <button disabled={busy} onClick={() => void run('finish')}>完成授权</button>
        <button disabled={busy} onClick={() => void run('disconnect')}>取消授权</button>
      </div>
    </> : account ? <>
      {needsKeys && <>
        <small>在 Last.fm 注册桌面应用，填写应用凭据。无需输入账户密码。</small>
        <button disabled={busy} onClick={() => void run('register')}>注册 Last.fm 应用</button>
        <input aria-label="API Key" placeholder="API Key" value={key} autoComplete="off" onChange={e => setKey(e.target.value)} />
        <input aria-label="Shared Secret" type="password" placeholder="Shared Secret" autoComplete="off" value={secret} onChange={e => setSecret(e.target.value)} />
      </>}
      <button disabled={busy || (needsKeys && (!key.trim() || !secret.trim()))} onClick={() => void run('begin')}>连接 {service}</button>
    </> : error ? <button disabled={busy} onClick={() => void run('status')}>重试</button> : <small>正在读取账户…</small>}
    {error && <small role="alert">{error}</small>}
  </section>
}
