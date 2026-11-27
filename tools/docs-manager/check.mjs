import { fileURLToPath } from "node:url"
import { isDocumentedPath, loadAllDocuments, normalizeRepoPath } from "./lib.mjs"

const root = fileURLToPath(new URL("../../", import.meta.url))
const requested = new Set(process.argv.slice(2).map(normalizeRepoPath))
const documents = (await loadAllDocuments(root)).filter((document) =>
  requested.size ? requested.has(document.path) : isDocumentedPath(document.path))

let problems = 0
for (const document of documents) {
  requested.delete(document.path)
  for (const issue of document.issues) {
    console.log(`${document.path} [${issue.severity}] ${issue.message}`)
    problems++
  }
}
for (const missing of requested) {
  console.error(`未找到索引文档 ${missing}`)
}
console.log(`已检查 ${documents.length} 篇文档，发现 ${problems} 项问题。`)
process.exitCode = problems || requested.size ? 1 : 0
