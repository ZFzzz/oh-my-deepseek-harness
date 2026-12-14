# Vue 组件和组合式函数评审

检查 Vue 单文件组件的 template、script、style，以及实际由 Vue 消费的 JS/TS 组合式函数、路由、状态模块。先从锁文件、已安装类型或宿主附带资料确认 Vue 2/3、编译器、Vue Router、Pinia 和组件库版本。Vue 2 与 Vue 3 的 API、模板优先级和响应式限制不同。Options API 与 Composition API 都可能是有效实现。缺少版本且会改变结论时列待确认。

继续执行 JS-20 至 JS-22、FE-01 至 FE-11 和通用工程质量检查。以下 VUE 编号为本 Skill 自写检查，不是官方 lint 编号。

## Vue 2 / Vue 3 高频致命坑速查表（先确认版本再逐条核对）

| 适用版本 | 看到什么代码特征 | 必须追查什么 | 什么情况直接判错 |
| --- | --- | --- | --- |
| **Vue 2 & 3** | 同元素写 `v-if` + `v-for` | 核对项目版本与变量作用域 | Vue 3 中 `v-if` 先执行读不到循环项直接报错；Vue 2 每次渲染全量遍历再隐藏（VUE-06） |
| **Vue 2 专属** | `this.obj.newKey = v`、`delete this.obj.k`、`this.arr[i] = v` | 该属性是否在 `data()` 中预先声明 | Vue 2 `Object.defineProperty` 监听不到新增属性与下标赋值，视图不更新，需 `$set`/`splice` |
| **Vue 2 专属** | 改 `v-model`（`value`/`input`）或 `.sync` / `beforeDestroy` | 父子组件绑定与生命周期钩子名 | 事件名不匹配或把 Vue 3 钩子 `onUnmounted`/`modelValue` 误用到 Vue 2（VUE-04） |
| **Vue 3 专属** | `watch(state.foo, fn)` / `watch(props.foo, fn)` | 传入的是标量快照还是 getter/ref | 传标量快照永远不会触发更新，必须改为 `() => state.foo`（JS-20） |
| **Vue 3 专属** | `const { a, b } = reactive(...)` 或 `useXxxStore()` | 解构的是状态字段还是 action 方法 | 直接解构状态失去响应式，需用 `toRefs` / `storeToRefs`（VUE-08、VUE-14） |
| **Vue 2 & 3** | `watch` 内有 `async`/`await` | 快速切换监听源时旧请求晚到 | 缺少 `onCleanup`/取消令牌/请求序号校验，旧响应覆盖新数据（JS-21、VUE-11） |
| **Vue 2 & 3** | 直接给 prop 赋值、`v-model="props.x"` 或原地改 prop 数组/对象 | 数据所有权与父组件来源 | 破坏单向数据流，引发警告或父级状态静默污染（VUE-02） |
| **Vue 2 & 3** | `v-for` 用 `:key="index"` | 列表能否增删、过滤、排序且含输入/局部状态 | 插入或删除项后表单草稿/选中态错位到另一条记录（VUE-05） |
| **Vue 2 & 3** | `mounted`/`onMounted`/`activated` 注册监听、定时器、图表实例 | `beforeDestroy`/`onUnmounted`/`deactivated` 是否成对销毁 | 页面切换或 KeepAlive 反复进入后回调成倍触发、内存泄漏（VUE-12） |
| **Vue 2 & 3** | 同一路由组件切换 `route.params`/`query` | 是否只把拉数写在 `mounted`/`created` | 复用组件时参数变了但页面仍显示上一条数据（VUE-13） |

## 组件、模板与状态

| 编号 | 核对方式与应报条件 | 可接受情况 |
| --- | --- | --- |
| VUE-01 组件名称与职责 | 核对项目组件名、文件名、prop、emit 和 composable 命名。多词组件名、PascalCase/kebab-case 依当前规范。定位根组件与业务组件真实职责，优先复用已有组件及组合函数。 | 项目允许的 App 根组件、单一业务术语、现有 Options API。 |
| VUE-02 Props 与单向数据流 | 查直接赋值 prop、嵌套对象/数组修改、从 props 复制成不更新的本地状态。追到父组件来源、更新方式及所有权。应由拥有者更新的状态通过事件或约定的 v-model 更新。 | 明确共享可变对象语义，或只以 prop 初始化且业务要求独立编辑草稿。 |
| VUE-03 Props 声明与默认值 | 核对 required、类型、默认值及父级实际传值。Options API 中对象/数组默认值应独立构造，`withDefaults` 等语法按版本核对。 | 所有实例通过工厂获得独立值，或确为共享不可变常量。 |
| VUE-04 Emits 与 v-model | 对照声明、实际事件名、payload、父组件监听和修饰符。Vue 3 普通 v-model 的 modelValue/update:modelValue 与具名模型逐端核对。检查重复发事件、更新未到达和组件事件与原生处理混用。 | 按组件公开接口成对声明和消费，使用已支持版本的 defineModel。 |
| VUE-05 列表 key | 插入、删除、重排时检查同一实体的 key 和组件局部状态归属。重复业务 ID、索引、随机 key 要结合列表可变性与状态生命周期判定。 | 固定、无局部状态且不发生重排的列表可按项目 lint 约定处理。 |
| VUE-06 v-if / v-for | 查同元素混用条件和遍历、作用域、过滤顺序及渲染成本。Vue 3 中 v-if 优先于 v-for，不能访问后者在同元素声明的别名。优先已有计算结果或外层条件。 | 条件与迭代分别在合适层级，模板 key 位置符合实际 Vue 版本。 |
| VUE-07 模板表达式 | 查模板中的分支、重复筛选、重复格式化和有副作用的方法调用。标出实际重复计算、状态写入和渲染次数。可复用现有纯计算属性时给出具体改法。 | 简短展示表达式、参数化的纯方法、计算成本可忽略的调用。 |
| VUE-08 响应式解构与引用 | 核对 reactive 对象的普通解构、替换 reactive 根对象、ref 的 .value、浅层响应式和组合函数返回值。Vue 3.5+ script setup 中直接解构 defineProps 有编译器转换，不能套用普通解构结论。 | toRef/toRefs、getter、返回 ref 的组合函数，或明确只需初始快照。 |
| VUE-09 computed 纯度与缓存 | 查计算 getter 内赋值、原地排序共享列表、请求、计时器和状态同步。对照依赖、返回值、读者及副作用触发时机。纯派生值优先合理复用 computed。 | 可写 computed 的 setter 按明确契约更新源状态，getter 保持纯净。 |
| VUE-10 单一状态来源 | 从模板反向追 ref、computed、watch、store 与 props。查 watch 相互同步、同一派生值存多份、无必要的镜像变量。保留有独立编辑、缓存或异步提交职责的状态。 | 表单草稿与已提交值需要独立生命周期，或明确具有历史快照用途。 |
| VUE-11 侦听与 DOM 更新 | 查 watch 来源、immediate/deep/flush、watchEffect 异步依赖、监听失效后的旧任务。需要更新后的 DOM 时核对 nextTick 或 post flush。清理 API 与 Vue 版本一致。 | watcher 只同步业务源且不读 DOM，已有竞态保护，登记具体例外。 |
| VUE-12 生命周期与外部资源 | 查事件、定时器、订阅、ResizeObserver、图表、滚动监听等创建和释放。推演离开、重新进入、KeepAlive 激活/停用、异步创建后卸载。自动停止的同步组件 watcher 与外部资源区别对待。 | 库明确拥有和释放资源，或资源确实需要跨组件持续存在。 |
| VUE-13 路由与重复进入 | 核对 route.params/query 的实际类型和响应式访问，追同组件复用时参数变化、重新取数及清理。不要用类型断言把数组或 null 变成字符串。 | 路由明确使用 key 重建组件且已核对调用链，或参数固定不随生命周期变化。 |
| VUE-14 Store 和组合函数 | 查 store 普通解构导致状态快照、模块级 ref 意外共享、多个页面重复请求和状态。核对 Pinia storeToRefs 适用范围、状态所有权和 composable 实例关系。 | 有意共享的应用状态，普通方法解构符合库版本语义，独立页面状态无需 store。 |
| VUE-15 模板 ref 与条件渲染 | 查 mount 前、v-if 移除后、异步渲染后和列表 key 变化后的 DOM/组件 ref；对照调用时机、null 分支和第三方组件公开方法。 | 已由 mounted/nextTick/条件分支保证合法实例。 |
| VUE-16 样式范围与版本 | 查 scoped、:deep、全局选择器、组件根节点样式和动态 class/style。定位污染其他组件、废弃选择器不受版本支持、重复主题规则或具体布局问题。 | 有明确全局主题目的、组件库要求的深层样式覆盖和版本兼容理由。 |
| VUE-17 生命周期相关测试 | 对交互、组件契约和状态改动核对已有组件测试、路由复用案例或宿主实测结果，列关键场景的预期。无运行记录就标为源码推断。 | 纯文案修改不要求新增组件测试，已有针对该行为的覆盖可以复用。 |

## 明确版本差异

- Vue 2 对新增对象属性、数组索引直接赋值及 length 修改有响应式限制。Vue 3 Proxy 的行为不同。只在实际版本和绑定路径成立时报告。
- Vue 3.3、3.4、3.5 先后扩展类型宏、defineModel、响应式 Props 解构、侦听清理等能力。不能建议采用目标编译器不支持的宏或 API。Vue 3.5 的 `onWatcherCleanup` 必须同步注册，异步回调可按现有 `onCleanup` 约定实现。
- Vue 3 并未废弃 Options API。优先核对当前项目风格和实际维护成本，避免仅因为使用 data、methods 而建议迁移。
- Vue 官方 Style Guide 存在早期版本背景。组件行为以目标版本文档、编译器及本地代码为准，风格建议以项目采纳情况为准。

## 参考来源

以下为维护者溯源入口，当前尚未联网逐条核验版本。运行时无需访问。

- [Vue 官方 Style Guide](https://vuejs.org/style-guide/)（组件命名、props、key、条件遍历及样式范围）。
- [eslint-plugin-vue 官方规则](https://eslint.vuejs.org/rules/)（`vue/no-mutating-props`、`vue/require-v-for-key`、`vue/no-use-v-if-with-v-for`、`vue/no-side-effects-in-computed-properties`、`vue/require-explicit-emits`、`vue/multi-word-component-names` 等。是否启用由项目配置和目标插件版本决定）。
- Vue 官方 [响应式基础](https://vuejs.org/guide/essentials/reactivity-fundamentals.html)、[Props](https://vuejs.org/guide/components/props.html)、[Computed](https://vuejs.org/guide/essentials/computed.html)、[Watchers](https://vuejs.org/guide/essentials/watchers.html)、[组件 v-model](https://vuejs.org/guide/components/v-model.html)、[模板引用](https://vuejs.org/guide/essentials/template-refs.html)。
- [Vue Router Composition API](https://router.vuejs.org/guide/advanced/composition-api.html)、[Pinia 核心概念](https://pinia.vuejs.org/core-concepts/)、[SFC script setup](https://vuejs.org/api/sfc-script-setup.html)。

报告中的规范意见填写 VUE 编号、命中的项目条款和原代码。有确认的模板编译错误、状态错误或功能回归时按缺陷处理。待确认事项给出决定结论的版本、调用点或配置。覆盖明细实际记录 script、template、style 的检查内容。
