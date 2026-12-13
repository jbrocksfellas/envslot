import * as React from "react"

export type Crumb = { label: string; href?: string }

const CrumbContext = React.createContext<{
  crumbs: Crumb[]
  set: (c: Crumb[]) => void
}>({ crumbs: [], set: () => {} })

export function CrumbProvider({ children }: { children: React.ReactNode }) {
  const [crumbs, set] = React.useState<Crumb[]>([])
  const value = React.useMemo(() => ({ crumbs, set }), [crumbs])
  return <CrumbContext.Provider value={value}>{children}</CrumbContext.Provider>
}

export const useCrumbState = () => React.useContext(CrumbContext).crumbs

export function useCrumbs(crumbs: Crumb[]) {
  const { set } = React.useContext(CrumbContext)
  const key = JSON.stringify(crumbs)
  React.useEffect(() => {
    set(JSON.parse(key) as Crumb[])
    document.title = [...(JSON.parse(key) as Crumb[])]
      .reverse()
      .map((c) => c.label)
      .concat("envslot")
      .join(" · ")
  }, [key, set])
}
