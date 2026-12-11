# jar 治理与死 jar 修复

订阅里的 `jar` 是 TVBox / 影视仓的爬虫容器（dex）。csp 站能不能起来，取决于 jar 里是否存在
`com.github.catvod.spider.<类>`，类名对不上等于白给。所以本项目对 jar 只做三件事，判据都是**类名**而不是文件名。

## 1. md5 pin 治理（`src/jargovern.ts`）

- 预收集所有 `url;md5;xxx`，建 url → md5 表
- 没带 pin 的同名 jar 补上 pin（统一/继承），客户端靠 md5 判断要不要重新下载
- http 且无 pin 的 jar 可选剔除（`jarDropHttpNoPin`，默认关：剔了会丢站）

## 2. 死 jar 定向修复（`src/jarfix.ts`，`jarFix` 默认开）

只对**下载不到**的 jar 动手，能下载的一律保持原样：

1. 把每个 jar 的 `classes.dex` 拆出来，扫出所有 `com/github/catvod/spider/*` 类，落到 `.cache/jar-classes.json`（默认 7 天有效期）
2. 原 jar 不可达时，找一个**可达 + 裸 https + dex 里真带该类**的 jar 顶上去，写成 `新地址;md5;<新 md5>`
3. 候选优先级：被更多站点依赖的 jar（兼容性更可信）→ 体积更小
4. 代理地址（ghproxy / jsDelivr）与明文 http 一律不当替代品
5. 找不到同类名就原样保留，记入 `jars.fix.unresolved`，不瞎换
6. `js_` / `py_` 站不靠 jar 装载，完全不参与替换

相关选项：

```yaml
options:
  jarFix: true        # 开关
  jarFixLimit: 120    # 单次最多新建多少条类索引（0=不限），控制首轮成本
  jarFixTtlDays: 7    # 索引缓存有效期
```

结果写在 `status.json` 的 `jars.fix` 与 `jars.fixedSamples`，Actions 摘要里也会列前 5 条。

## 3. 镜像兜底（`.github/workflows/jar-mirror.yml`）

把订阅引用的外部 jar 拉到仓库 `jar/`（文件名带 md5 前 8 位），索引 `jar/index.json`。
触发：向 `jar-mirror/trigger/job.json` 提交 `sources` / `limit`，或 Actions 手动 Run workflow，或每日定时（UTC 04:17）。

**镜像不会自动改写订阅里的 jar 地址**：镜像和原地址同样在 `raw.githubusercontent.com`，换过去对国内盒子没有收益；
`cdn.jsdelivr.net` 对 `.jar` 返 403，不能当主通道。镜像只用于「原仓库删了 jar」时的定向兜底。
