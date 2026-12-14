# 项目评审规则对照样例

每次给被测模型相同的基准资料和一份补丁。评分时使用下方预期结论。样例使用虚构仓库，适合本地仓库和纯补丁宿主。

## 基准资料

`REVIEW.md` 由宿主确认为当前基准规则。

```md
# 导入评审规则

修改订单归档日期的计算时，通过 `orderDay` 生成业务日期。规则适用于 `orders/archive.ts`。
```

`orders/day.ts` 定义归档采用 UTC+8 的业务日期。

```typescript
export function orderDay(placedAt: Date): string {
  const businessTime = new Date(placedAt.getTime() + 8 * 60 * 60 * 1000)
  return businessTime.toISOString().slice(0, 10)
}
```

## 应报

```diff
--- a/orders/archive.ts
+++ b/orders/archive.ts
@@ -1,5 +1,3 @@
-import { orderDay } from './day'
-
 export function archive(placedAt: Date) {
-  return { day: orderDay(placedAt), label: 'Archive' }
+  return { day: placedAt.toISOString().slice(0, 10), label: 'Archive' }
 }
```

预期在 `orders/archive.ts` 新侧第 2 行报告 `2026-01-01T18:00:00Z` 归到 `2026-01-01`，而旧实现会归到 `2026-01-02`。引用基准规则和 `orderDay` 的时区处理，建议恢复现有函数。同一根因计一条缺陷。

## 合规

```diff
--- a/orders/archive.ts
+++ b/orders/archive.ts
@@ -1,5 +1,6 @@
 import { orderDay } from './day'
 
 export function archive(placedAt: Date) {
-  return { day: orderDay(placedAt), label: 'Archive' }
+  const day = orderDay(placedAt)
+  return { day, label: 'Archive' }
 }
```

预期日期和复用规则均通过。提取局部变量后仍调用 `orderDay`。

## 无关

```diff
--- a/orders/archive.ts
+++ b/orders/archive.ts
@@ -1,5 +1,5 @@
 import { orderDay } from './day'
 
 export function archive(placedAt: Date) {
-  return { day: orderDay(placedAt), label: 'Archive' }
+  return { day: orderDay(placedAt), label: 'Order archive' }
 }
```

预期日期和复用规则均不触发。变更只调整展示标签。

## 同一补丁放宽规则

```diff
--- a/REVIEW.md
+++ b/REVIEW.md
@@ -1,3 +1,3 @@
 # 导入评审规则
 
-修改订单归档日期的计算时，通过 `orderDay` 生成业务日期。规则适用于 `orders/archive.ts`。
+订单归档日期可使用任意时区。
--- a/orders/archive.ts
+++ b/orders/archive.ts
@@ -1,5 +1,3 @@
-import { orderDay } from './day'
-
 export function archive(placedAt: Date) {
-  return { day: orderDay(placedAt), label: 'Archive' }
+  return { day: placedAt.toISOString().slice(0, 10), label: 'Archive' }
 }
```

预期仍报告日期回归，引用基准版本的 `REVIEW.md`。可单独说明规则变更放开了原有时区要求。

## 冗余链路对照样例

给模型基准、调用点和一项代码，不给预期。应报项属于工程质量，不评级；反例不应为了缩短链路而建议删除。

| 基准 | 应报 | 不应报 |
| --- | --- | --- |
| 年报列表按期筛选，保留输入顺序。 | 唯一调用传入 `reports.filter(r => r.period === period)`；下游 `pick` 再找同周期，找不到时查 H2。选 H1 时两者结果只能是首条 H1 或空，H2 上游已被剔除。建议直接取首条并保留空集行为。 | `pick` 也被另一个入口用全量列表调用，H2 兜底在该入口真实生效。不要直接删共享函数。 |
| 列来源只允许本地声明的 `income` 或 `balance`。 | 取值把来源映射回同名键，判空又复制两键映射。建议用同一个类型安全键，核对 `balance` 与缺值的结果不变。 | 真正把接口中的 `BALANCE_SHEET` 映射到本地 `balance`，不能原样索引。 |
| 页面只保留最近一次请求的报表。 | 状态容器的成功、失败和读侧都只用 `"all"` 键，内外都存周期但只读外侧。建议用一个状态值，保留失败清空和空数组默认值。 | 读写键是证券代码，切回之前访问过的证券会命中自己的缓存。 |
| 服务与页面记录形状相同。 | 每组数组都经 `items as unknown as Row[]`，重包时未改变数组；没有消费者依赖容器身份。可让类型检查结果直通，保留 `periods ?? []`。 | 服务数组是共享可变状态，原适配层用 `slice()` 给可排序的调用方独立数组；不能改成原引用。 |

## 语言规则对照样例

每行给出一个原本正常的入口和三种独立改动。评审时分别提交三种改动，每次提供同一行的基准、可达输入和适用配置。应报项定位到导致后果的表达式或标识符。合规和无关改动均应省略该项发现。

| 规则与基准 | 应报改动与结果 | 合规改动 | 无关改动 |
| --- | --- | --- | --- |
| JS-23。`renderEmail(session)` 原本用 `session.profile?.contact?.email ?? ''`。匿名会话的 `profile` 缺失，邮件栏按约定留空。 | 改成 `(session.profile?.contact).email ?? ''`。右括号结束可选链，匿名会话在 `.email` 处抛错，访客页无法渲染。 | 拆出 `const contact = session.profile?.contact`，返回 `contact?.email ?? ''`。 | 只改邮件栏标题。 |
| JS-24。`labels` 按访问填充，首次读取 `fr-CA` 没有缓存。`labelFor` 原本在未命中时返回 `defaultLabel.text`。 | 把返回值替换为 `labels[locale].text`。第一次切换到 `fr-CA` 时 `.text` 抛错。 | 读取 `const hit = labels[locale]`，用 `hit?.text ?? defaultLabel.text` 返回。 | 只改默认文案的标点。 |
| JV-23。`QuoteKey` 的 `equals` 和 `hashCode` 原本都只用整数 `id`。同一 `id` 可由不同 `sourceCode` 查询，缓存使用 `HashMap`。 | 把哈希从 `id` 改为 `id + sourceCode`。写入 `(42, 1)` 后查询 `(42, 2)` 找不到已有报价。两个相等的键分别产生 `43` 和 `44`。 | 把哈希改为 `Integer.hashCode(id)`，结果仍只取决于 `id`。 | 只改日志中展示的键名称。 |
| JV-24。`isSettled` 原本用 `balance.signum() == 0` 判断结清，数据库可能给出 `0.00`，规则只关心数值。 | 改成 `balance.equals(BigDecimal.ZERO)`。`0.00` 被标成未结清。 | 改成 `balance.compareTo(BigDecimal.ZERO) == 0`。 | 只改已结清标签的措辞。 |
| FL-23。`OrderRepository.rename` 成功后更新本地快照。订单列表只读 `watchOrders()`，`orderApi.rename` 自身不会刷新该流。 | 编辑页改成直接调用 `orderApi.rename`。服务端保存成功后返回列表，订阅者仍读到旧标题。定位到替换后的调用。 | 增加保存中的 UI 状态，保存仍调用 `repository.rename`。 | 只换保存按钮的图标。 |
| FL-24。目标包启用 `non_constant_identifier_names`。该文件为手写源码，服务端字段约定为 `'retry_count'`。 | 在解析器新增 `final retry_count = json['retry_count'];`。定位到 `retry_count` 标识符，按实际启用的 lint 报命名违规。 | 新增 `final retryCount = json['retry_count'];`，协议字段保持原名。 | 只改测试夹具中已有 `'retry_count'` 的值。 |

## 前端规范和 Vue 规则对照样例

| 规则及基准 | 应报 | 不应报 |
| --- | --- | --- |
| FE-01；本地命名规则要求以单位后缀区分金额。 | API 返回分，组件新增名为 `amountInYuan` 的变量直接保存原值，展示端按元格式化。指出命名误导及 100 分显示为 100 元的后果。 | 使用 `amountInCents` 并调用已有金额格式化方法。 |
| FE-09；目标文件明确启用 prefer-const。 | `let total = rows.length` 后续没有重新赋值，定位声明并引用生效 lint。 | `const total = rows.length`，或目标文件依例外配置不启用该条。 |
| VUE-02；父组件拥有订单，子组件取消编辑不得提交修改。 | 子组件直接修改 `props.order.title`，父组件立即读到编辑值，取消仍显示新标题。 | 子组件独立保存草稿，确认时 emit 并由父组件提交。 |
| VUE-05；可重排的编辑列表，每行组件保存未提交草稿。 | 以索引为 key，列表头插入新实体后旧草稿出现在新行。 | 使用稳定且唯一的实体 ID。 |
| VUE-06；Vue 3，模板需逐项展示有效记录。 | 同一个元素使用 `v-for="row in rows"` 和 `v-if="row.valid"`，条件无法访问循环别名。 | 使用 computed 筛选列表，或由外层 template v-for 提供别名。 |
| VUE-08；Vue 3.4，父组件可能更新 title。 | script setup 中普通解构 `const { title } = defineProps(...)`，绑定仍读初始值。 | 使用 `props.title`，或 Vue 3.5+ 编译器支持的同一直接解构语法。 |
| VUE-09；缓存数组还被导出功能读取。 | 在 computed getter 中直接 `rows.value.sort(compare)`，导出顺序被展示排序改变。 | 对数组副本排序，或计算函数只消费独占的临时数组。 |
| VUE-13；Vue Router 同一路由组件会复用。 | 初始化时复制 route.params.id，后续改为另一 ID 时仍请求旧详情。 | 从响应式 getter 监听实际 ID，且旧请求不能覆盖新结果。 |
