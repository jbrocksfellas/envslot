import {
  FileQuestionIcon,
  ShieldAlertIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { Link } from "wouter"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import { ApiError, errorMessage } from "@/lib/api"

export function ErrorState({
  error,
  what = "page",
}: {
  error: unknown
  what?: string
}) {
  const status = error instanceof ApiError ? error.status : 0
  const Icon =
    status === 404
      ? FileQuestionIcon
      : status === 403
        ? ShieldAlertIcon
        : TriangleAlertIcon
  return (
    <Empty className="my-16">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Icon />
        </EmptyMedia>
        <EmptyTitle>
          {status === 404
            ? `This ${what} doesn't exist`
            : status === 403
              ? "You don't have access"
              : "Something went wrong"}
        </EmptyTitle>
        <EmptyDescription>
          {status === 404
            ? `It may have been deleted or renamed, or you may not have access to it.`
            : errorMessage(error)}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <Button variant="outline" asChild>
          <Link href="/">Back to overview</Link>
        </Button>
      </EmptyContent>
    </Empty>
  )
}

export function PageSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 md:px-8 md:py-8">
      <div className="flex items-center gap-4">
        <Skeleton className="size-10 rounded-lg" />
        <div className="flex flex-col gap-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-32" />
        </div>
      </div>
      <Skeleton className="h-9 w-full max-w-md" />
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  )
}
