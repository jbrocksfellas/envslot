import * as React from "react"
import { json } from "@codemirror/lang-json"
import { StreamLanguage } from "@codemirror/language"
import { properties } from "@codemirror/legacy-modes/mode/properties"
import { EditorView } from "@codemirror/view"
import CodeMirror from "@uiw/react-codemirror"
import { useTheme } from "@/components/theme-provider"

export type EditorLanguage = "env" | "json" | "text"

const transparent = EditorView.theme({
  "&": { backgroundColor: "transparent" },
  ".cm-gutters": { backgroundColor: "transparent" },
  ".cm-activeLineGutter": { backgroundColor: "transparent" },
})

export default function CodeEditor({
  value,
  onChange,
  readOnly,
  language,
  autoFocus,
}: {
  value: string
  onChange?: (value: string) => void
  readOnly?: boolean
  language: EditorLanguage
  autoFocus?: boolean
}) {
  const { resolvedTheme } = useTheme()
  const extensions = React.useMemo(
    () => [
      ...(language === "json"
        ? [json()]
        : language === "env"
          ? [StreamLanguage.define(properties)]
          : []),
      EditorView.lineWrapping,
      transparent,
    ],
    [language]
  )
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      readOnly={readOnly}
      editable={!readOnly}
      autoFocus={autoFocus}
      theme={resolvedTheme}
      extensions={extensions}
      minHeight="320px"
      basicSetup={{
        foldGutter: false,
        autocompletion: false,
        highlightActiveLine: !readOnly,
        searchKeymap: true,
      }}
    />
  )
}
