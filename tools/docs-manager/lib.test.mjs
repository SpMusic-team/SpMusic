import assert from "node:assert/strict"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"

import {
  buildDocumentIndex,
  contentVersion,
  isEditablePath,
  loadAllDocuments,
  normalizeRepoPath,
  resolveDocumentAssetPath,
  titlesAgree,
  validateMetadata,
} from "./lib.mjs"

test("normalizeRepoPath normalizes separators and blocks traversal", () => {
  assert.equal(normalizeRepoPath("docs\\requirements.md"), "docs/requirements.md")
  assert.throws(() => normalizeRepoPath("../outside.md"), /仓库以外/)
  assert.throws(() => normalizeRepoPath("docs/data.json"), /Markdown/)
})

test("editable paths are limited to project documentation", () => {
  assert.equal(isEditablePath("docs/tasks/sp-001.md"), true)
  assert.equal(isEditablePath("README.md"), true)
  assert.equal(isEditablePath(".agents/prompt/PM_Agent.md"), false)
  assert.equal(isEditablePath(".agents/skills/shadcn/SKILL.md"), false)
})

test("metadata validation reports missing fields", () => {
  const issues = validateMetadata({ title: "测试" }, true)
  assert.ok(issues.some((item) => item.message.includes("doc_id")))
  assert.ok(issues.some((item) => item.message.includes("updated")))
})

test("legacy metadata values are visible as warnings", () => {
  const issues = validateMetadata({ doc_type: "requirements", owner_agent: "PM Agent" }, true)
  assert.ok(issues.some((item) => item.code === "INVALID_METADATA_VALUE" && item.severity === "warning"))
  assert.ok(issues.some((item) => item.code === "LEGACY_OWNER" && item.severity === "warning"))
})

test("the index does not scan local copies or count their IDs as duplicates", async (context) => {
  const root = await mkdtemp(path.join(tmpdir(), "spmusic-doc-index-"))
  context.after(() => rm(root, { recursive: true, force: true }))
  const content = '---\ndoc_id: TEST-EXAMPLE\n---\n# Example\n'
  for (const file of ["docs/example.md", ".local-handoff/copy/docs/example.md", ".agents/skills/example/SKILL.md"]) {
    const absolute = path.join(root, file)
    await mkdir(path.dirname(absolute), { recursive: true })
    await writeFile(absolute, file.startsWith(".agents/") ? "# Example skill" : content)
  }
  const documents = await loadAllDocuments(root)
  assert.deepEqual(documents.map((item) => item.path).sort(), [".agents/skills/example/SKILL.md", "docs/example.md"])
  assert.ok(documents.every((item) => item.issues.every((issue) => issue.code !== "DUPLICATE_DOC_ID")))
})

test("content versions are stable and content-sensitive", () => {
  assert.equal(contentVersion("same"), contentVersion("same"))
  assert.notEqual(contentVersion("same"), contentVersion("changed"))
})

test("document index applies query and metadata filters", () => {
  const base = {
    path: "docs/a.md",
    title: "Alpha",
    excerpt: "music player",
    content: "music player",
    modifiedAt: "2026-01-01T00:00:00.000Z",
    metadata: { doc_type: "requirement", status: "active", owner_agent: "lead", version_scope: "v0.1" },
    editable: true,
    internal: false,
    issues: [],
  }
  const index = buildDocumentIndex([base, { ...base, path: "docs/b.md", title: "Beta", content: "other" }], {
    query: "Alpha",
    docType: "requirement",
  })
  assert.equal(index.documents.length, 1)
  assert.equal(index.documents[0].title, "Alpha")
})

function makeDoc(path, metadata = {}) {
  return {
    path,
    title: path,
    excerpt: "",
    content: "",
    modifiedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    metadata: { ...metadata },
    editable: true,
    internal: false,
    issues: [],
  }
}

test("document index exposes unified filter schema and applies declared fields", () => {
  const base = {
    path: "docs/changes/bugs/BUG-0001.md",
    title: "Bug 1",
    excerpt: "",
    content: "",
    modifiedAt: "2026-01-01T00:00:00.000Z",
    metadata: {
      doc_type: "change",
      status: "done",
      owner_agent: "lead",
      version_scope: "project",
      severity: "中",
      module: "歌词页",
    },
    editable: true,
    internal: false,
    issues: [],
  }
  const other = {
    ...base,
    path: "docs/changes/bugs/BUG-0002.md",
    title: "Bug 2",
    metadata: { ...base.metadata, severity: "高", module: "播放控制器" },
  }

  const docs = [base, other]

  const severityIndex = buildDocumentIndex(docs, { severity: "中" })
  assert.equal(severityIndex.documents.length, 1)
  assert.equal(severityIndex.documents[0].path, "docs/changes/bugs/BUG-0001.md")

  const moduleIndex = buildDocumentIndex(docs, { module: "播放控制器" })
  assert.equal(moduleIndex.documents.length, 1)
  assert.equal(moduleIndex.documents[0].path, "docs/changes/bugs/BUG-0002.md")

  const bothIndex = buildDocumentIndex(docs, { docType: "change", severity: "中", module: "歌词页" })
  assert.equal(bothIndex.documents.length, 1)
  assert.deepEqual(bothIndex.filterSchema.map((field) => field.key), [
    "doc_type",
    "status",
    "owner_agent",
    "version_scope",
    "severity",
    "module",
    "priority",
  ])
  // module=歌词页 会引导 severity 的可用值只剩「中」。
  assert.deepEqual(bothIndex.facets.severity.map((option) => option.value), ["中"])
  // 只筛 docType 时 severity 两个值都在，并带计数。
  const typeOnlyIndex = buildDocumentIndex(docs, { docType: "change" })
  assert.deepEqual(typeOnlyIndex.facets.severity.map((option) => option.value).sort(), ["中", "高"])
  assert.equal(typeOnlyIndex.facets.severity.find((option) => option.value === "中").count, 1)

  const ignoredIndex = buildDocumentIndex(docs, { docType: "change", undeclared: "x" })
  assert.equal(ignoredIndex.documents.length, 2)
})

test("filter fields accept multiple values with OR semantics", () => {
  const docs = [
    makeDoc("docs/a.md", { doc_type: "task", status: "ready", owner_agent: "lead", version_scope: "v0.1" }),
    makeDoc("docs/b.md", { doc_type: "task", status: "in-review", owner_agent: "lead", version_scope: "v0.1" }),
    makeDoc("docs/c.md", { doc_type: "task", status: "done", owner_agent: "lead", version_scope: "v0.1" }),
  ]

  const commaSeparated = buildDocumentIndex(docs, { status: "ready,in-review" })
  assert.equal(commaSeparated.documents.length, 2)

  const arrayValues = buildDocumentIndex(docs, { status: ["ready", "done"] })
  assert.equal(arrayValues.documents.length, 2)

  const single = buildDocumentIndex(docs, { status: "ready" })
  assert.equal(single.documents.length, 1)
})

test("facets are guided by other active filters and exclude their own field", () => {
  const docs = [
    makeDoc("docs/changes/bugs/BUG-0001.md", {
      doc_type: "change",
      status: "done",
      severity: "中",
      module: "歌词页",
      owner_agent: "lead",
      version_scope: "project",
    }),
    makeDoc("docs/changes/bugs/BUG-0002.md", {
      doc_type: "change",
      status: "done",
      severity: "高",
      module: "播放控制器",
      owner_agent: "lead",
      version_scope: "project",
    }),
    makeDoc("docs/tasks/sp-022-thumbnail.md", {
      doc_type: "task",
      status: "draft",
      priority: "高",
      module: "音频后端",
      owner_agent: "lead",
      version_scope: "project",
    }),
  ]

  // 只筛 docType=change 时，severity 选项只剩变更文档的值，任务卡的 priority 不再污染它。
  const changeIndex = buildDocumentIndex(docs, { docType: "change" })
  assert.deepEqual(changeIndex.facets.severity.map((option) => option.value).sort(), ["中", "高"])
  assert.deepEqual(changeIndex.facets.module.map((option) => option.value).sort(), ["播放控制器", "歌词页"])

  // severity 自己的筛选不缩小自己的可选值，方便继续多选。
  const selfIndex = buildDocumentIndex(docs, { severity: "中" })
  assert.deepEqual(selfIndex.facets.severity.map((option) => option.value).sort(), ["中", "高"])

  // 状态筛选也会引导其他字段：只看 draft 时，severity 不再出现 change 文档的值。
  const draftIndex = buildDocumentIndex(docs, { status: "draft" })
  assert.equal(draftIndex.documents.length, 1)
  assert.deepEqual(draftIndex.facets.severity, [])
})

test("document index sorts by requested field and order", () => {
  const docs = [
    makeDoc("docs/b.md", { doc_id: "B-1", doc_type: "change" }),
    makeDoc("docs/a.md", { doc_id: "A-1", doc_type: "change" }),
  ]

  const byTitle = buildDocumentIndex(docs, { sort: "title", order: "asc" })
  assert.deepEqual(byTitle.documents.map((document) => document.path), ["docs/a.md", "docs/b.md"])

  const byDocId = buildDocumentIndex(docs, { sort: "docId", order: "desc" })
  assert.deepEqual(byDocId.documents.map((document) => document.metadata.doc_id), ["B-1", "A-1"])
})

test("query field tokens narrow results and merge with explicit filters", () => {
  const docs = [
    makeDoc("docs/changes/bugs/BUG-0001.md", {
      doc_id: "BUG-0001",
      doc_type: "change",
      status: "done",
      severity: "中",
      owner_agent: "lead",
    }),
    makeDoc("docs/changes/optimizations/OPT-0001.md", {
      doc_id: "OPT-0001",
      doc_type: "change",
      status: "draft",
      priority: "高",
      owner_agent: "lead",
    }),
  ]

  const byDocId = buildDocumentIndex(docs, { query: "doc_id:OPT-0001" })
  assert.deepEqual(byDocId.documents.map((document) => document.path), ["docs/changes/optimizations/OPT-0001.md"])

  // 搜索框里的 status:done 与显式 status=draft 取并集。
  const merged = buildDocumentIndex(docs, { query: "status:done", status: "draft" })
  assert.equal(merged.documents.length, 2)

  // 引号包裹的多词值（这里用 title 演示，owner 现在收敛为单值 lead）。
  const quoted = buildDocumentIndex(docs, { query: 'title:"OPT"' })
  assert.equal(quoted.documents.length, 1)
})

test("title mismatch tolerates subtitles and genre prefixes", () => {
  // 括号副标题、版本标注、体裁前缀都只是信息量差异，不是标题冲突。
  assert.equal(titlesAgree("动态播放列表的持久化格式设计（SpMusic 自定）", "动态播放列表的持久化格式设计"), true)
  assert.equal(titlesAgree("Poweramp 设置项逆向（build-1035）", "Poweramp 设置项逆向"), true)
  assert.equal(titlesAgree("决策：v0.1 真实音频范围", "v0.1 真实音频范围"), true)
  assert.equal(titlesAgree("测试报告：封面清晰度对比", "封面清晰度对比"), true)
  // 真正的措辞差异仍然要报出来。
  assert.equal(titlesAgree("结构拆分结论", "评分持久化设计"), false)
  // 任一侧为空时不判定，避免把缺字段当成标题冲突。
  assert.equal(titlesAgree("", "任意标题"), true)
})

test("issues filter narrows documents with validation problems", () => {
  const clean = makeDoc("docs/clean.md", { doc_id: "C-1", doc_type: "change" })
  const warning = {
    ...makeDoc("docs/warn.md", { doc_id: "W-1", doc_type: "change" }),
    issues: [{ code: "WARN", message: "提示", severity: "warning" }],
  }
  const error = {
    ...makeDoc("docs/error.md", { doc_id: "E-1", doc_type: "change" }),
    issues: [{ code: "ERR", message: "错误", severity: "error" }],
  }

  assert.equal(buildDocumentIndex([clean, warning, error], { issues: "any" }).documents.length, 2)
  assert.equal(buildDocumentIndex([clean, warning, error], { issues: "errors" }).documents.length, 1)
  assert.equal(buildDocumentIndex([clean, warning, error], { issues: "none" }).documents.length, 1)
})

test("internal documents are hidden unless explicitly included", () => {
  const base = makeDoc("docs/tasks/sp-001.md", { doc_type: "task", status: "ready", version_scope: "v0.1" })
  const internalDoc = { ...base, path: ".agents/skills/shadcn/SKILL.md", internal: true }

  const hidden = buildDocumentIndex([base, internalDoc], {})
  assert.deepEqual(hidden.documents.map((document) => document.path), ["docs/tasks/sp-001.md"])

  const shown = buildDocumentIndex([base, internalDoc], { includeInternal: true })
  assert.equal(shown.documents.length, 2)
})

test("document image assets resolve relative to the markdown document", () => {
  const asset = resolveDocumentAssetPath(
    process.cwd(),
    "docs/ui/player-shell.md",
    "assets/player-shell-prototype.png",
  )
  assert.equal(asset.relativePath, "docs/ui/assets/player-shell-prototype.png")
  assert.equal(asset.contentType, "image/png")
})

test("document image assets reject unsupported and outside paths", () => {
  assert.throws(
    () => resolveDocumentAssetPath(process.cwd(), "docs/ui/player-shell.md", "assets/data.json"),
    (error) => error.code === "IMAGE_ASSET_ONLY",
  )
  assert.throws(
    () => resolveDocumentAssetPath(process.cwd(), "docs/ui/player-shell.md", "../../../secret.png"),
    (error) => error.code === "ASSET_OUTSIDE_REPOSITORY",
  )
})
