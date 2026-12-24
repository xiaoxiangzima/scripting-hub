# 给 AI 的 Scripting 开发守则（本项目必须遵守）

> 任何 AI（不只是本 App 内的助手）在本项目写代码前先读这份文件。
> 真实 API 签名速查见 `docs/SCRIPTING_API.md`。
> 目标：零白屏、零布局返工、一次交付。

## 0. 绝对不要猜 API

Scripting 的组件 / 修饰符是自定义 SDK，跟 SwiftUI / React 都不一样，训练数据里的“看起来差不多”写法经常直接报错或运行时白屏。

- 写任何组件前，确认它的真实 props 类型（`scripting_reference` 的 `docs` / `apis` 查询工具，或本仓库 `docs/` 下整理的签名）。
- 写完必须做到：**类型检查 0 错误** 才算交付。
- 不确定的属性，宁可用最朴素的组件组合，也不要臆造 prop 名。

## 1. 已知会白屏 / 出错的写法（血泪教训）

### LabeledContent
```tsx
// ❌ 错误：label 只接受 VirtualNode，字符串会整页白屏
<LabeledContent label="可用总余额" value="¥12.34" />
// ✅ 正确：字符串标签用 title；自定义视图才用 label={<Text>…</Text>}
<LabeledContent title="可用总余额" value="¥12.34" />
```

### background 的形状
```tsx
// ❌ 对象形式 capsule 必须带 style
background={{ style: fill, shape: { type: "capsule" } }}
// ✅ 直接用字符串简写，或用对象时带 style
background={{ style: fill, shape: "capsule" }}
background={{ style: fill, shape: { type: "capsule", style: "circular" } }}
background={{ style: fill, shape: { type: "rect", cornerRadius: 12, style: "continuous" } }}
```

### 自定义组件的 prop 名不要用修饰符同名词
`padding` / `frame` / `toolbar` 这类名字，Scripting 会把 prop **再当视图修饰符套一次**到组件输出上。
```tsx
// ❌ Shell 返回的根视图会被外部再加一层 padding(11)：
//    小组件 widgetBackground 不在真正根上 → 背景四周缩进、系统底色露出（角变尖/铺不满）
<Shell padding={11} />

// ✅ 换名字
function Shell(props: { pad?: CommonViewProps["padding"] }) { ... }
<Shell pad={11} />
```

### 颜色 / 样式类型
- 颜色常量被推断成 `string` 时传给 `foregroundStyle` 等联合类型会报错；用 `const C: Color = "#..."` 或 `as const`，别用 `as any` 乱掩盖。
- 视图类 prop（`header` / `footer` / `toolbar` / 子节点）只接受视图节点，字符串要用 `<Text>…</Text>` 包。

### 其他
- hooks（`useState` / `useRef` / `useEffect`）只能在组件函数顶层调用。
- 不要在渲染期直接访问可能不存在的全局（`fetch`、`UIImage`、`Widget`）：用 `(globalThis as any).xxx` 判空，并 `try/catch`。
- 小组件根组件 children 类型用 `VirtualNode | Array<VirtualNode | null | undefined> | null`，不要 `ReadonlyArray`（JSX children 类型会报 readonly）。
- 页面/组件结构参考：根 `NavigationStack` → `List`，`Navigation.present({ element: <Page /> })`，关闭后 `Script.exit()`。

## 2. 小组件背景铺满的标准写法（参考「中国电信余额流量」）

```tsx
// 组件根：无 padding 的 ZStack 承载背景
<ZStack
  frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
  widgetBackground={bg}            // 应用内预览时用 background={bg}
>
  <VStack
    spacing={6}
    padding={11}                   // padding 只在内容层
    frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "center" }}
  >
    {children}
  </VStack>
</ZStack>
```

- 透明 / 模糊 / 模拟透明小组件模式：外层保持透明，内层垫半透明磨砂圆角卡。
- 不要在带 padding 的视图上直接挂 `widgetBackground`。

## 3. 交付前的验证闭环（缺一不可）

1. **类型检查**：`get_typescript_diagnostics`（或等价工具）整个项目 0 错误。
2. **实际渲染**：
   - 页面：`scripting-ts project "<脚本名>"`（进程保持存活无报错 = 页面已正常展示等待关闭，属正常）。
   - 小组件：`scripting-ts widget "<脚本名>" --family systemMedium --screenshot`，**看截图**确认布局/背景。
3. **桌面生效**：改完小组件代码后，需 `Widget.reloadAll()` 或桌面删掉重加 / 点组件刷新按钮，否则桌面仍显示旧的 timeline。
4. 修改前先 `git diff`/读现有代码，改后只动必要的部分。

## 4. 排查问题的套路（比猜有用）

- 用户有截图时：可以裁剪放大、按像素测量（3x = 3px/pt）来确定缩进/颜色/圆角，对齐代码里的数值（比如缩进 11pt 恰好等于 `padding: 11`）。
- 先找本机其他能正常工作的项目当参照（本机 scripts 目录里有「中国电信余额流量」「天气日程小组件数据版」等）。
- 组件写错了先看真实报错与类型声明，不要用“看起来像 SwiftUI”的写法硬套。
