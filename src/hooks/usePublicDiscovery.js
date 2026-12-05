import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient.js'

export function usePublicDiscovery(rpc, args) {
  const key = JSON.stringify(args)
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState(null)

  useEffect(() => {
    if (!supabase || key === 'null') return
    const controller = new AbortController()
    let active = true
    setState(null)
    async function load() {
      try {
        const { data, error } = await supabase.rpc(rpc, JSON.parse(key))
          .abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]))
        if (error) throw error
        if (active) setState({ key, rows: data ?? [], error: false })
      } catch {
        if (active) setState({ key, rows: [], error: true })
      }
    }
    load()
    return () => { active = false; controller.abort() }
  }, [key, revision, rpc])

  const current = state?.key === key ? state : null
  return {
    rows: current?.rows ?? [],
    loading: Boolean(supabase && !current && key !== 'null'),
    error: current?.error ?? !supabase,
    retry: () => setRevision(value => value + 1),
  }
}
