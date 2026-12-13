import * as React from "react"
import { PlusIcon, SearchIcon } from "lucide-react"
import { useCrumbs } from "@/components/app/crumbs"
import { GrantDialog, useAllTargets } from "@/components/app/dialogs"
import { GrantsTable } from "@/components/app/grants-table"
import { Page, PageHeader } from "@/components/app/page"
import { ErrorState } from "@/components/app/states"
import { Button } from "@/components/ui/button"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { useGrants } from "@/lib/queries"

export function AccessPage() {
  useCrumbs([{ label: "Administration" }, { label: "Access" }])
  const grants = useGrants()
  const [open, setOpen] = React.useState(false)
  const [filter, setFilter] = React.useState("")
  const targets = useAllTargets(open)
  const q = filter.trim().toLowerCase()
  const list = (grants.data ?? []).filter(
    (g) =>
      !q ||
      `${g.username} ${g.target} ${g.role} ${g.scope}`.toLowerCase().includes(q)
  )

  if (grants.isError) return <ErrorState error={grants.error} />
  return (
    <Page>
      <PageHeader
        title="Access"
        description="Who can see what. Admins aren't listed: they can see everything."
        actions={
          <Button onClick={() => setOpen(true)}>
            <PlusIcon />
            Give access
          </Button>
        }
      />
      <InputGroup className="max-w-sm">
        <InputGroupInput
          placeholder="Filter by person, project or role"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
      </InputGroup>
      <GrantsTable
        grants={list}
        loading={grants.isPending}
        showTarget
        empty={
          q
            ? "Nothing matches that filter."
            : "Nobody besides admins has access yet."
        }
      />
      <GrantDialog open={open} onOpenChange={setOpen} targets={targets} />
    </Page>
  )
}
