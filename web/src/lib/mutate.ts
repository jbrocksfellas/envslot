import {
  useMutation,
  useQueryClient,
  type QueryKey,
} from "@tanstack/react-query"
import { toast } from "sonner"
import { errorMessage } from "./api"

export function useAction<TVars = void, TData = unknown>(
  fn: (vars: TVars) => Promise<TData>,
  opts: {
    success?: string | ((data: TData, vars: TVars) => string)
    invalidate?: QueryKey[]
    onSuccess?: (data: TData, vars: TVars) => void
    quietErrors?: boolean
  } = {}
) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSuccess: async (data, vars) => {
      await Promise.all(
        (opts.invalidate ?? []).map((queryKey) =>
          qc.invalidateQueries({ queryKey })
        )
      )
      if (opts.success)
        toast.success(
          typeof opts.success === "function"
            ? opts.success(data, vars)
            : opts.success
        )
      opts.onSuccess?.(data, vars)
    },
    onError: (err) => {
      if (!opts.quietErrors) toast.error(errorMessage(err))
    },
  })
}
