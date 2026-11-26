# BoxVisual

BoxVisual 是一个 Windows 包装结构工作台。它把矢量展开图和三维纸面放在同一个工程里，可编辑尺寸、折痕、开孔和切线，并导出 SVG 或 PDF。

[Windows 安装版](https://mootop.top/software/boxvisual/#download) · [使用帮助](https://mootop.top/docs/boxvisual/) · [GitHub Releases](https://github.com/zhangweixsw/BoxVisual/releases) · [MIT 许可证](LICENSE)

安装后可在左下角的「指南 → 检查更新」查看新版本。也可以手动运行新版安装包。Illustrator 桥接是可选功能，核心绘图、折叠和导出可离线运行。

### 从源码构建

使用 Node.js 22、MSVC C++ Build Tools、Windows SDK 和 Rust MSVC。运行 `npm ci` 安装依赖，`npm test` 执行测试，`npm run package` 构建 Windows 安装包。源码构建可自行打包，官方更新会核对发布签名。

维护者发布新版本时，更新 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 和 `src-tauri/tauri.conf.json` 的版本。用同一把发布签名密钥构建，并将安装包、签名、摘要与 `latest.json` 放到同一个 GitHub Release。详见 [更新发行说明](docs/releasing.md)。

## 项目演进

Windows 纸质包装结构设计工具。以对象、点、边、面选择及三维方向框为核心交互，支持多对象、钢笔、基本图形、拉伸、折痕、折叠、开孔、切断与 SVG/PDF 矢量展开图。React / TypeScript / Three.js + Tauri 2；Rust 负责桌面工程文件原子保存。本版使用独立 Worker 执行受限表达式、阻尼最小二乘 / Householder QR 求解及特征重建；柔性预览保持移除。

## 0.7 统一展开图与刚性位置锁定

所有对象显示在同一毫米工作区，二维可绘制独立图形。Sheet.netPosition 保存二维位置，view.netCamera 保存统一观察状态；工程版本升级为 4。PlacementConstraint 使用持久点、边、面引用，以依赖排序和 2×2 平移方程求解边距、居中及水平／垂直偏移，不改变材料几何。所有几何命令、打开恢复和参数 Worker 完成后统一重算位置；冲突保留最后有效工程。SVG 全部导出使用同一排布。

检查：npm test；node scripts/workspace-qa-v7.mjs；node scripts/workspace-qa-v7.mjs --native；node scripts/example-qa-v7.mjs --native；node scripts/regression-v7.mjs --native。

## 0.6.2 复制、悬浮参数与框选

Alt 拖动复制孔位及纸张，复制保留可编辑几何历史并重建实体身份。参数组标题可直接拖出，独立移动、折叠、停靠和本机布局记忆；不卸载正在编辑的内容。两视图支持点、边、对象的包含或相交框选、Shift 加选，多对象可整体变换。

检查：npm test；node scripts/interaction-qa-v6.2.mjs；node scripts/interaction-qa-v6.2.mjs --native；node scripts/regression-v6.2.mjs --native；node scripts/white-screen-qa-v6.2.mjs --native。

## 0.6.1 孔位编辑白屏修复

编辑中的无效圆角和孔轮廓按孔显示错误，保留输入并阻止提交；安全占位轮廓不进入切割。增加顶层渲染恢复页及恢复副本保存，修正有效小尺寸孔的下限不一致。

验证：npm test；node scripts/white-screen-qa.mjs；node scripts/white-screen-qa.mjs --native；node scripts/regression-v6.1.mjs --native；node scripts/boundary-qa.mjs。

## 0.6 多孔与可逆编辑

选面后连续画多种孔轮廓，统一“应用切孔”；从孔组入口或双击孔边返回历史步骤，调整、停用或恢复孔。支持双视图同步选择、框选、拖动、复制，持续联动的水平 / 垂直 / 网格排列，净距 / 中心距、对齐与单孔形状和位置例外。网格保持行列，例外的实际净距明确显示。

版本 3 增加 HoleBatchFeature、独立 HoleItem ID、排列与槽位、启用和例外状态，DimensionBinding 增加 holeId。旧单孔按需转换，保留父特征和轮廓来源 ID。Worker 校验输入并重建整段历史，错误不提交；孔组编辑不直接覆盖最终网格。

验证：npm test；node scripts/qa-v6.mjs；node scripts/holes-qa-v6.mjs；node scripts/parameters-qa-v6.mjs；node scripts/qa-v6.mjs --native。

## 0.5.2 局部纸样联动

默认尺寸编辑使用“局部联动（折纸）”：只将目标边的材料端点作为变量，连接这些端点的轮廓与折痕同步更新，其他材料节点不动。折痕与轮廓的共点会显式保留，避免共线轮廓简化后牵动远处纸面。默认两端对称调整，若其中一端是固定基准则只移动另一端。局部驱动按记录的建模阶段重放；解除绑定会保留最后有效形状。原有整体形状求解仍可在“尺寸联动方式”中选择，其直角和平行开关只在该模式下显示。

示例脚本：scripts/create-local-example.ts。专项检查：node scripts/qa-v5.2.mjs；交付 EXE：node scripts/qa-v5.2.mjs --native。

## 运行

```powershell
npm ci
npm run dev
powershell -ExecutionPolicy Bypass -File scripts/desktop.ps1 dev
powershell -ExecutionPolicy Bypass -File scripts/desktop.ps1 build
```

构建需要 MSVC C++ Build Tools、Windows SDK、Rust MSVC。本工程可使用 `.tools/cargo` 和 `.tools/rustup` 独立工具链。安装包包含 WebView2 离线安装程序；已存在 WebView2 的电脑可直接运行单独的 EXE。

## 工作流与交互

- 默认一个 240×180 mm 基础平面，进入边模式，使用实体带边线显示。顶部“平面”立即添加对象；右侧对象管理器可切换、复制和删除对象。
- 1/2/3/4：对象、点、边、面选择。Shift 单击多选点或边。三维与底部展开图联动。
- E/R/T：移动、旋转、缩放。方向框包含轴向和轴间平面控制。对象可自由放置；组件沿局部 X/Z 修改纸样，Y 法向移动整体抬升对象，使纸样可展开。一次完整拖动对应一次撤销。
- Ctrl＋拖移动轴：单条外边沿局部 X/Z 向外拖动生成 0° 平面延伸，沿 Y 法向拖动生成 ±90° 纸面；新边保持选中，可连续拉伸。右侧长度与角度回改以操作前纸样重建，保持同一个连接折痕 ID。
- D：外轮廓直边拉伸，新增材料并在连接处生成指定角度折痕。橙色箭头向右拖增加长度，或输入精确距离。曲线边不支持直接拉伸。
- C：选面时经过中心生成折痕，选边时向内偏移生成折痕；也可在纸面点击两点定义贯穿折线。F 选折痕并调整角度、山谷方向和固定侧。
- P 钢笔：点击添加直线节点，按住拖动创建贝塞尔手柄，点击起点或 Enter 闭合，Backspace 撤回节点。闭合后切到点模式、移动工具，可拖动锚点和已存在的切线手柄。
- 矩形、椭圆、圆角矩形：在工作平面上按住拖动创建，或从右侧按尺寸创建，每个图形都是独立对象。
- 选面后点击矩形 / 圆 / 椭圆 / 圆角矩形 / 钢笔，预览后“确定开孔”；H 提示选面并进入圆孔工具。孔边界、折痕、已有孔及自交检查不通过时保留草图并禁止提交。K 切割。直线切割贯穿纸样；折线首尾靠近不同外边缘后完成。
- 右键拖动旋转视角，Shift＋右键或中键平移，滚轮缩放；Alt＋左键旋转仍支持。普通左键选择与建模。
- 右侧“精确移动”输入 X/Y/Z 毫米增量后应用；对象使用世界坐标（Y 向上），组件使用当前折叠面的局部坐标。拖动轴时右侧实时显示最近位移。
- 视图提供顶、底、前、后、左、右及 3D 复位；实体带边线、实体、线框可切换。选中边加粗橙色显示，三轴带字母标识。
- Shift 拖轴临时关闭吸附；S 切换吸附，Home 适配视图，F1 / ? 查看指南，Esc 取消当前整次拖动。
- Ctrl+S 保存、Ctrl+O 打开、Ctrl+Z 撤销、Ctrl+Shift+Z 重做、Ctrl+D 复制对象、Esc 取消。

## 0.5 双视图与参数

中央横向分隔条拖动实时调整上下尺寸，双击恢复 70/30；两区可分别最大化，收起后恢复高度。展开图滚轮围绕鼠标缩放，中键 / Shift＋右键平移，Home 适配当前视图。手动相机在窗口缩放时保持毫米显示比例。视图变化不进入几何历史。

选直边按 L，名称全工程唯一，支持中文、跨对象引用、四则运算及括号。长度 mm 与无单位比例检查；公式引用 AST 保存参数 ID，改名不破坏依赖。拾取未绑定源边会明确建立基准尺寸。循环、失效引用、约束冲突、孔越界等错误保留上次有效模型。

代码分工：cadTypes.ts 是持久数据契约；cad.ts 负责特征回放及来源映射；expressions.ts 是受限解析器和依赖 / 单位检查；solver.ts 使用解析基础约束与派生特征数值导数、QR 解最小二乘；parameter.worker.ts 隔离参数求解，带修订号并拒绝过期结果；cadValidation.ts 在加载时校验输入。Net.tsx 使用材料坐标和每纸相机，Scene.tsx 将同一实体及草图映射到折起面。

二维、三维与导出读取同一求解后的纸样。普通编辑写成特征；切割按来源重建；布尔运算合并的共线边恢复精确来源接点，无法确认的实体明确拒绝绑定。每次参数应用原子提交并支持完整撤销。

## 文件与导出

`.boxvisual` 当前版本 3，保存 CAD 基础草图、特征历史、参数 AST 与绑定、稳定实体 ID、固定基准和二维相机。旧版 1 迁移为基础几何，不伪造历史。0.2 可选 `outlinePath` 保存控制点及 in/out 贝塞尔手柄；轮廓同步细分为多边形用于三维显示与几何运算。打开时检查节点、坐标和轮廓一致性。

SVG 使用实际 mm 尺寸与 viewBox，包含 CUT、FOLD_MOUNTAIN、FOLD_VALLEY、GUIDE 和可选 DIMENSION 分组。钢笔和基本图形的贝塞尔曲线直接输出为 C 路径，PDF 同样输出矢量三次曲线。页面边界包含贝塞尔解析极值。

开孔、切断、拉伸等布尔运算将轮廓转为精细折线并清除原曲线控制点，避免导出过期轮廓。曲线显示默认细分容差 0.04 mm。不含印刷图文、原生 AI 文件往返、生产折弯补偿或曲线折痕。复杂闭环折痕提供提示，不保证自动闭合。

## 检查

```powershell
npm test
npm run build
node scripts/qa-v6.mjs            # 多孔、排列、编辑、保存与撤销；需 dev server
node scripts/holes-qa-v5.mjs      # 水平、竖直、旋转、折起面上的绘孔
node scripts/interactions-v5.mjs # 方向轴、点面选择与钢笔拖拽
node scripts/viewport-qa-v5.mjs # 导航、显示与精确位移
node scripts/extrusion-qa-v5.mjs # Ctrl 拖轴、连续拉伸与角度回改
node scripts/native-qa-v5.mjs       # release EXE 与桌面保存
```

报告保存于 `artifacts/qa-v5`、`artifacts/interactions-v5`、`artifacts/native-qa-v5`。交付目录中的使用说明与验收记录对应具体发行版本；旧版报告不计入本版验证。

## 参数绑定与整体模式

参数表明确显示直接驱动、通过引用联动、仅计算数值三种状态。已有用户参数可通过“绑定到选中边”或“在视图中选择驱动边”恢复绑定，保留参数 ID、名称和公式；不允许默默覆盖另一驱动参数。点击驱动参数会高亮相应边。

在“整体形状求解”模式下取消“保持直角与平行”，与公式一起应用，可以让同一纸样对边满足 B=180 mm、A=B-2 mm。设置只放开外轮廓自动推断的夹角 / 平行关系，固定基准、第一条边的方向和纸面连接保留，孔轮廓的形状约束保留；该选项仅适用于整体模式；新建边尺寸默认采用局部联动。设置与绑定随工程保存并完整撤销。

本版验证：npm test；node scripts/qa-v5.2.mjs；node scripts/regression-v5.2.mjs；node scripts/qa-v5.2.mjs --native。

## 0.7.1 二维拖动和六视图

Net 在图形内部允许整体平移，保留边／点命中区及位置锁定。Scene 标准六视图使用 OrthographicCamera，3D 使用 PerspectiveCamera；相机切换同步 OrbitControls、TransformControls、射线拾取和轴标签，适配保留当前方向和投影。

检查：node scripts/views-qa-v71.mjs；node scripts/views-qa-v71.mjs --native。

## 0.7.2 拉伸末端选择修复

提交拉伸及参数修改时，从最终拓扑按特征 outer 边 ID 解析选择，避免布尔轮廓与历史重建轮廓的索引偏移。检查：node scripts/extrusion-selection-qa-v72.mjs；加 --native 运行交付 EXE。

## 0.8 刚性折纸联动

三维组件移动以既有折角为自由度，编译折痕图、阻尼最小二乘与 QR 求解，不改变材料坐标。固定面可更换并保持姿态，角度锁定随版本 5 工程保存。检查：node scripts/folding-qa-v8.mjs；加 --native 检查交付 EXE。

## 0.9 多轴旋转与三维几何约束

R 显示世界 X/Y/Z 旋转环，组件旋转复用刚性折纸逆运动学。SpatialConstraint 通过持久点/边/面引用定义十类姿态关系；Worker 使用阻尼最小二乘与 QR 求解，工程修订号保护过期结果，同纸样保持固定根面、跨对象可刚性移动目标。统一命令、尺寸重建和恢复入口均检查活动约束；失败保留旧模型。格式 6 兼容读取 1–5。

检查：npm test；node scripts/spatial-qa-v9.mjs；加 --native 测试交付 EXE。详见交付/多轴旋转与几何约束说明-0.9.md。

## 0.9.1 多轴联动折叠

从 0.9.0 恢复基线继续优化，保留 XYZ 移动、Ctrl 拉伸和 R 三轴旋转。F 通过实际连接折痕上的活动面采样求解旋转目标，可切换原单折痕模式。createFoldSession 缓存拓扑、限制可影响选区的自由折痕，createFoldMesh 重用网格位置缓冲；鼠标目标按 RAF 合并。预览预算与最终求解分开，固定面、尺寸和锁角保持。无碰撞或柔性。

验证：npm run check；npm test；node scripts/linked-fold-qa-v91.mjs；加 --native 测试交付 EXE。版本文件、示例与检查记录见交付目录。

## 0.9.2 展开图尺寸编辑

Net 以固定屏幕字号显示低对比度直边尺寸，避让和省略密集短边，角度独立开关。本机保存显示偏好。双击边长走原参数 Worker，更新已有数值驱动或创建局部尺寸，保护公式并校验修订号；拉伸尺寸重放原特征及后续步骤；折角/世界位置/对象欧拉角通过统一命令和约束校验提交。显示数据与模型共源，视图及导出设置独立。

验证：npm run check；npm test；node scripts/net-dimensions-qa-v92.mjs；加 --native 测试交付 EXE。

## 0.9.3 独立边长与拉伸同步

新手动局部尺寸记录 preservedLengths，以阻尼最小二乘和 QR 保持其他独立边长；直线上的折痕交点保留共线，固定材料基准，允许位置和夹角改变。extrusionId 将两侧绑定到同一特征长度，统一参数 Worker 重算。格式 7 防止旧版忽略保持条件，兼容旧侧边尺寸转换。

验证：npm run check；npm test；node scripts/preserved-dimensions-qa-v93.mjs；加 --native 检查交付 EXE。完整报告见交付目录。

## 0.9.4 拉伸两侧独立编辑

展开图侧边尺寸框提供等长联动开关。independentSides 保存在拉伸特征，独立边使用局部尺寸及保持条件；取消、撤销、公式和恢复保持一致。格式 8 兼容旧工程。

检查：npm run check；npm test；node scripts/independent-sides-qa-v94.mjs；加 --native 测试交付 EXE。完整记录见交付/验收记录-0.9.4.md。

## Illustrator 手动刀模编辑

Illustrator 导入进入接近全屏的刀模工作台，使用本地几何关系和明确的图层/路径名称预分类，不调用 AI 服务。闭合外轮廓、内部孔及有效折线先由软件识别；不确定的线保留为“待指定”，可多选或框选修正。重新识别会保留人工指定的用途与锁定图层；旧 `.bvai` 标线来源未确认时重新预分类。

- 单击选择原始线段，Shift 多选；左向右框选完全包含对象，右向左框选相交对象；Shift 框选追加，Alt 框选减选。可切换整条路径选择、按图层/用途筛选、锁定图层及切换重合候选。
- 批量指定切线、折线、挖孔、开缝或忽略。只有明确指定的闭合孔才移除材料；开放边界、自交、悬空折线等问题可点击定位。曲线折叠暂不支持。
- 滚轮/触控板缩放，空格或中键拖动平移；Home 适合全部，F 适合所选。缩放比例以 1px/mm 为 100%。
- 节点工具支持拖动与毫米坐标输入；补直线、曲线精确剪断、连接/闭合开放端点、预览并合并端点均可撤销。吸附默认关闭，启用后为 8px。连接时 Shift 选择两个开放端点。
- Ctrl+Z 撤销、Ctrl+Shift+Z 重做、Ctrl+S 保存 `.bvdraft` 草稿，保存几何、人工分类和最多 100 步编辑历史；原始 `.bvai` 可单独保存。Esc 取消当前操作。
- 默认在识别和生成前修复 0.001 mm 内的微小间隙；可关闭，或在 0.000001～0.05 mm 范围内调整容差。修复包含端点对齐、端点落在线中部的精确剪断、同用途/同图层重叠直线去重及连续共线合并，全部可撤销，并报告端点移动距离。真实大间隙、不同用途及曲线保持独立。
- 分类完成后点击“检查并生成”；任何几何或分类修改都会使生成结果失效。检查通过才能导入，折角初始均为 0°。

验证：`npm test`、`npm run build`、`node scripts/manual-dieline-qa.mjs`、`node scripts/manual-dieline-repair-qa.mjs`、`node scripts/dieline-auto-qa.mjs`（需先启动本地开发服务）；`node scripts/manual-dieline-native-qa.mjs` 验证桌面版及实际 Illustrator 读取。

### 内部切线与折叠连接

切线同时支持闭合材料外轮廓和内部开放切割。内部切口与外边界相接形成三叉接点时，程序从切线网络提取闭合外轮廓，并保留内部切割，不再要求每条切线都独立闭合。切口仍参与实际纸面分割及折线连接计算；部分切开而仍有连接段可折叠，整条连接被切断则明确阻止作为折线导入。材料外悬空线、真实外轮廓缺口和自交仍需修复。

### 展开图删除线条

展开图左下角“线条编辑”支持点选、Shift 多选、拖动框选及 Ctrl 减选。下拉框可区分折线和内部切线，重合时可先筛选类型；选中后按 Delete 或点击“删除选中线”。空选时不会删除对象，外轮廓边不能在此直接删除。支持撤销、重做与保存重开；线条删除记录在 CAD 模型中，特征重建不会将已删线条恢复。

导入折线在二维、三维、选择命中及 SVG/PDF/Illustrator 导出中统一使用真实的有限端点，避免短斜折线被错误延长成贯穿纸面的对角线。手工创建的传统全幅折线行为保持不变。

验证：`node scripts/net-line-delete-qa.mjs`。


## 自动成型与混合群组

“折叠 100%”执行工程已有折角；“自动成型”独立生成折角候选。先在二维或三维选择固定面，打开自动成型，选择长方体、托盘或其他盒型，按需填写尺寸、配对边、允许接触面和目标锁角，再生成本地候选。预览中可调整折角、折叠顺序、锁角并重新求解。AI 建议仅在主动配置和确认上传后调用，返回方案仍须本地检查。

本地检查覆盖全部铰链连接（含闭环）、目标尺寸/配对条件、终态穿插和折叠过程。默认位置容差 0.1 mm、角度容差 0.1°。过程使用自适应细分和保守运动界限，计算额度耗尽显示“无法确认”。状态分为“满足已定义约束”“候选待确认”“检查失败”；待确认方案须明确接受后才能应用，失败方案不能应用。改变角度或工程会使旧报告失效；应用为一步撤销。任意盒型可能存在多解或无法满足约束，验证范围是刚性纸面几何，不包含真实纸材与制造保证。上限为 64 条折痕、128 个纸面，超限不截断。

属性栏“群组”支持创建、命名、追加收集、移除、清理失效成员、删除群组和恢复选择。可跨纸样收集点、外轮廓边、折线、内部切线和面；二维与三维同时高亮。按对象、类型筛选后进入兼容编辑；群组不绑定纸样移动或折叠，不支持嵌套。成员引用稳定实体 ID，无法映射时显示失效，不替换为附近实体。群组操作支持撤销重做，保存为版本 11 工程；旧工程按空群组加载。

验证：`npm test`、`npm run check`、`npm run build`、`node scripts/groups-formation-qa.mjs`（需开发服务）。

### 零厚度贴合与自动修复

自动成型可勾选“零厚度：允许共面贴合”，仅放行法向与平面距离符合检查容差的共面重叠，仍阻止纸面真正穿透。报告列出终态贴合纸面对，该设置保存到成型会话；默认关闭以兼容原检查。它不增加纸厚，也不代表材料或制造可行。

“自动修复当前候选”在本地限时尝试最多40个折角/顺序方案，保留锁角、目标条件及原始刀模。结果须完整重检；未解决问题保持失败或待确认。修复只更新预览，点击应用才以一步撤销写入工程。
