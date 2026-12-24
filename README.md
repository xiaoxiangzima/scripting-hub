# scripting-hub · Scripting 插件与技能更新总清单

本仓库是 iPhone「Scripting App」的**固定更新索引仓库**。根目录的 `manifest.json` 地址永久固定：

`https://raw.githubusercontent.com/xiaoxiangzima/scripting-hub/main/manifest.json`

- 本仓库只放索引与开发守则，**不放 Token、密码或私密源码**。
- 脚本安装包（`.scripting` / `.zip`）和技能包（zip）存放在公网可直连的 https 地址（例如 CDN 直链），通过 `packageUrl` 被清单引用。包链接每次更新都可以变，用户手机只需固定拉取上面的 `manifest.json` 地址。

## 给后续 AI / 维护者的更新流程（必读）

1. 修改任何 Scripting 组件代码前，先阅读本仓库的 `AI_RULES.md`（禁止猜 API、严格 TS 0 错 0 警、LabeledContent 用 `title` 或视图 `label`、`background` 字符串 shape 简写等）。
2. 新包必须用严格类型检查与实际运行验证通过后，上传成 https 可直连 zip 的直链（实测 HTTP 200 且前两个字节为 `PK`）。
3. 编辑根目录的 `manifest.json`，在 `items` 数组里新增或替换对应条目（同名同 `kind` 只保留最新一条）：
   - `name`（必填）：与包内 `script.json` 的 `name` 完全一致（这是官方 `Script.list()` 用来判断已安装的字段）。
   - `kind`（可选，默认 `"script"`）：普通脚本/小组件为 `"script"`；Agent 技能包（zip 根目录含 `SKILL.md`）为 `"skill"`。
   - `version`：语义化版本号字符串，如 `"1.2.4"`，每次发布必须递增。
   - `packageUrl`：zip / `.scripting` 包的 `https://` 直链。
   - `summary`：一句中文简介。
4. 更新 `manifest.json` 的 `updatedAt`（ISO 时间），通过 GitHub Contents API 提交到 `main` 分支。
5. 手机端「插件中心」已保存上述固定地址：用户打开「插件中心」点「刷新清单与本机已安装列表」即可看到更新。GitHub raw 缓存时间以响应头 `Cache-Control: max-age` 为准（通常约 5 分钟），刚提交未刷新时稍等再试。

## 本地预览 / 生成 manifest 的命令

本仓库 `tools/publish-manifest.mjs` 是零依赖 Node 脚本（Node 20+）：
- 自检：`node tools/publish-manifest.mjs --self-test`
- 本地构建：先把条目写在 `manifest.starter.json`（格式 `{"items":[...]}`），运行 `node tools/publish-manifest.mjs --build manifest.starter.json --out manifest.json`。
