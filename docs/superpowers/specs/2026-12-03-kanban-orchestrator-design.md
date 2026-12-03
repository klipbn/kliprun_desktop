# KlipRun — Kanban Orchestrator: задание на реализацию

2026-12-03 · основа: `main` @ `9a0628e` (0.0.45) · статус: к реализации после ревью пользователя

Документ самодостаточный: решения, поведение, модель данных, API, промпты агентов, порядок работ и критерии приёмки. Черновик «KlipRun — Kanban Orchestrator: дизайн фичи» учтён; где решения расходятся, действует этот документ.

## 0. С чего начать

1. Прочитай `AGENTS.md` репозитория и этот документ целиком. Правила `AGENTS.md` обязательны, краткая выжимка — в §19.
2. Работай в ветке `feature/orchestrator` от `main`. Коммиты, push и PR — только с явного разрешения пользователя в чате.
3. Заведи файл исполнения `docs/superpowers/plans/2026-12-03-kanban-orchestrator.md`: чек-лист фаз из §17, результаты проверок, отклонения. Обновляй его по ходу работы, как `docs/superpowers/plans/2026-10-19-workflow.md`.
4. Делай фазы по порядку. После каждой фазы прогони проверки из §16 и коротко отчитайся пользователю.
5. Если решение из документа не работает на практике (например, CLI не поддерживает флаг), не обходи его молча. Выбери ближайший вариант в духе документа, запиши в файл исполнения и сообщи пользователю.

## 1. Что строим

Новая страница **Orchestrator** рядом с Kanban. Пользователь заводит задачу в To Do: описывает её, выбирает агента и модель для этапов Plan, Implementation и Review, отмечает, после каких этапов остановиться для его проверки, и при желании включает надзирателя (Supervisor). Дальше KlipRun сам ведёт карточку по колонкам. Каждый этап — интерактивная сессия Claude Code или Codex в обычной вкладке терминала KlipRun, как будто её открыл сам пользователь. Агенты передают работу друг другу через файлы в папке задачи. Пользователь в любой момент может написать агенту в терминал, поправить план или вернуть задачу на доработку.

Что получает пользователь:

- доску `To Do | Plan | Implementation | Review | Done` с карточками в стиле Kanban;
- этапы, которые идут сами и останавливаются только на включённых гейтах или когда агенту нужен человек;
- автоматический возврат из Review в Implementation с лимитом;
- сессии этапов на обычном Kanban, в Office, Sessions и Statistics под именем `<задача> · <этап> · <модель>`;
- надзирателя, который по таймеру сверяет работу исполнителя с планом.

## 2. Решения

### 2.1 Отдельный модуль, а не движок Workflow

Пользователь попробовал страницу Workflow, и результат его не устроил. Оркестратор — отдельный модуль `engine/src/server/orchestrator/` со своей машиной состояний и хранилищем. `WorkflowRunner`, граф, канвас и страницу Workflow не используем и не меняем.

Почему Workflow не подходит (по коду `engine/src/server/workflow/`):

| В Workflow | Чем мешает | В оркестраторе |
| --- | --- | --- |
| Шаг завершается по первому событию конца хода (`consumeVisibleCompletion`) | Вопрос агента или реплика пользователя закрывают шаг с тем ответом, какой был на тот момент | Этап завершён, только когда ход закончился и файл этапа содержит `status: done` (§6.3) |
| Агенту велено сделать всё за один ход (`VISIBLE_NOTE`), ревьюер обязан вернуть только JSON (`parseReview`) | С агентом нельзя поговорить; невалидный JSON переводит прогон в Needs attention | Агент задаёт вопросы в терминале; вердикт записан в шапке `REVIEW-<n>.md` |
| Результаты прошлых шагов вклеиваются в промпт, а промпт лежит в `~/.kliprun_bun` | План нельзя посмотреть и поправить между шагами | Файлы лежат в папке задачи внутри проекта, промпт ссылается на них |
| Старт требует чистой рабочей копии; папка занята всё время прогона | С незакоммиченными правками не начать; гейт одной задачи блокирует остальные | База — снимок дерева; блокировка держится только от Implementation до Done |
| Доработка запускает новую сессию | Исполнитель теряет контекст | Доработка идёт в той же сессии исполнителя |
| Выполнение проверяли только на фейковых агентах (`docs/superpowers/plans/2026-10-19-workflow.md`, Validation boundary) | Поведение настоящих CLI не проверено | Обязательная живая приёмка с Claude Code и Codex (§16.4) |

Переиспользуем импортом или выносом в общий модуль (например, `engine/src/server/agentRuntime/`), не меняя поведение Workflow:

- очередь запросов на вкладку и протокол claim/reject: `workflow/visible.ts`, `DesktopStore.openWorkflowTerminal`, `AgentLaunch.workflow`;
- хук-скрипт конца хода и чтение его событий: `HOOK_SCRIPT` и логику `consumeVisibleCompletion` из `workflow/agents.ts`;
- проверку владения процессом и остановку группы процессов: `processStamp`, `stop` внутри `runVisible`;
- снимок дерева через временный индекс: `inspectWorkspace` из `workflow/git.ts`;
- фоновый хост агента для надзирателя: `workflow/agentHost.ts`, `protocol.ts`, `process.ts`;
- каталог моделей: `availableModels`.

Тесты Workflow должны проходить без изменений. `ownedProcessAlive` ищет процесс по строке `workflow/agentHost.ts`; если переносишь хост, поправь и это место.

### 2.2 Сводка решений

| Вопрос | Решение |
| --- | --- |
| Агенты этапов | Claude Code и Codex: у обоих есть хук конца хода. OpenCode и Antigravity — фаза 4 |
| Где идёт этап | Интерактивная сессия во вкладке терминала KlipRun. Фоновый режим — фаза 4 |
| Когда этап завершён | Конец хода плюс файл этапа со `status: done`, или кнопка Finish stage |
| Передача информации | Файлы в `<рабочая папка>/.kliprun/tasks/<slug>/`, исключённые через `info/exclude` |
| Вердикт ревью | Поле `verdict` в шапке `REVIEW-<n>.md`; файл пишет сам ревьюер |
| Гейты по умолчанию | После Plan и после одобренного Review |
| Лимит автовозвратов | 3, допустимо от 0 до 10 |
| Сессии прошлых этапов | Живут до Done; исполнитель один на все раунды; ревьюер новый в каждом раунде |
| Несколько задач в одной папке | Блокировка от первого Implementation до Done или Stop, остальные ждут в очереди; Plan идёт параллельно. Worktree — фаза 4 |
| Команды на этапе Plan | Только читающие; менять файлы проекта нельзя (проверяется снимком) |
| Done | Ничего не коммитит, показывает дифф задачи. Commit и PR — фаза 4 |
| Вкладки задачи в Done | Закрываются (`closeTerminals: on_done`, можно выбрать `never`); сессии остаются в истории |
| Надзиратель | Только Implementation, фоновый, только чтение, по таймеру; по умолчанию лишь уведомляет |
| Имя надзирателя | Supervisor: имя `server/watcher.ts` уже занято наблюдателем за файлами |
| Workflow | Не меняем; правило «один пишущий агент на папку» общее для обеих функций |

## 3. Термины

- **Задача (task)** — карточка Orchestrator.
- **Этап (stage)** — `plan`, `implementation` или `review`.
- **Раунд (round)** — номер прохода Implementation и Review: 1, 2 и так далее. Растёт при каждом возврате в Implementation.
- **Попытка (attempt)** — один запуск этапа в раунде. Restart stage создаёт новую попытку того же раунда.
- **Запуск вкладки (launch)** — процесс агента во вкладке терминала. Одна вкладка может обслуживать несколько попыток, например все раунды исполнителя.
- **Гейт** — остановка после этапа для проверки человеком (`pauseAfter`).
- **Удержание (hold)** — разовая остановка после текущего этапа. Её включает пользователь, ручная работа во вкладке (§8.5) или надзиратель.
- **Файл этапа** — `PLAN.md`, `IMPLEMENTATION-<n>.md` или `REVIEW-<n>.md`.
- **База (baseline)** — снимок дерева перед первым Implementation; от него считается дифф задачи.
- **Блокировка папки** — право задачи менять файлы в репозитории или папке.

## 4. Сценарии

### 4.1 Основной

1. To Do → New task: название, описание, папка, агенты и модели, гейты, надзиратель → Save & Start (или Save, а потом перетащить карточку в Plan).
2. KlipRun создаёт папку задачи, `TASK.md` и промпт, затем открывает вкладку `Fix login redirect · Plan · opus` с Claude Code. Пользователь видит работу и отвечает на вопросы прямо в терминале.
3. Агент пишет `PLAN.md` со `status: done` и заканчивает ход. Срабатывает гейт: карточка остаётся в Plan с жёлтой рамкой, приходит уведомление `Fix login redirect · Plan ready for review`.
4. Пользователь правит `PLAN.md` во вкладке Files и нажимает Approve & continue.
5. Implementation: вкладка `Fix login redirect · Implementation · gpt-5.1-codex` с Codex. Надзиратель раз в 20 минут сверяет работу с планом.
6. Агент пишет `IMPLEMENTATION-1.md`, KlipRun сохраняет `changes/round-1.diff` и запускает Review в новой вкладке Claude Code.
7. Ревьюер пишет `REVIEW-1.md` с `verdict: changes_requested`. KlipRun отправляет исполнителю в его же вкладку строку со ссылкой на промпт раунда 2. Дальше раунд 2, Review 2 и вердикт `approved`.
8. Гейт после Review → Approve → Done. Вкладки задачи закрываются, сессии остаются в Sessions.

### 4.2 Агент задаёт вопрос

Агент спросил что-то и закончил ход, не записав файл этапа. Карточка показывает `Waiting for you: the agent ended its turn without PLAN.md`. Пользователь отвечает в терминале, и следующий конец хода проверяется заново.

### 4.3 Пользователь пишет во вкладку завершённого этапа

Пока идёт Implementation, пользователь задаёт вопрос планировщику во вкладке Plan. KlipRun включает удержание после Implementation и показывает на карточке баннер `Manual work in the Plan session` с кнопкой Don't hold. Ничего не останавливается и не закрывается.

## 5. Интерфейс

Постоянные надписи — по-английски. Названия задач и проектов показываются так, как их ввёл пользователь.

### 5.1 Страница и навигация

- Маршрут `/orchestrator`. Кнопка в верхней панели — сразу после Kanban. Пункт меню View → Orchestrator.
- Горячие клавиши идут в порядке кнопок панели (правило из CHANGELOG): Control+1 Sessions, Control+2 Kanban, **Control+3 Orchestrator**, Control+4 Office, Control+5 Git, Control+6 Workflow, Control+7 Usage, Control+8 Statistics. Обнови `DesktopCommands.swift`, `ShortcutHelp.tsx`, `webMenu.ts` и тесты, где упоминаются Control+N.
- `DesktopStore.showPage` должен принимать путь `/orchestrator`.
- Данные страница получает опросом `GET /api/orchestrator` раз в 2 секунды, пока страница видна (или через существующий поток `routes/stream.ts`, если так проще).

### 5.2 Колонки

`To Do | Plan | Implementation | Review | Done`. Колонку вычисляет движок из состояния задачи (§12.2), отдельно она не хранится.

- В заголовке колонки — общее число карточек и отдельный бейдж с числом карточек, которые ждут пользователя.
- Карточки, которые ждут пользователя или требуют внимания, поднимаются наверх.
- В Done видны последние 20 карточек, остальные открываются по Show all. Карточки из Done можно архивировать (скрыть).
- Над доской: New task, Search (по названию, описанию, проекту, агенту и модели), фильтр проекта — как на Kanban.

### 5.3 Карточка

Верх и низ — как у `SessionCard`: используй те же стили и компоненты, где это возможно, и `HarnessIcon` для агентов.

- Строка 1: иконка состояния (идёт, ждёт вас, ошибка, в очереди, готово), название, время последнего изменения.
- Строка 2: проект и ветка.
- Строка 3: полоса этапов P / I / R. Каждый сегмент окрашен по статусу и содержит иконку агента, подсказка: `Plan · Claude Code · opus · done in 6m`. Выключенный этап приглушён.
- Строка 4: текущее состояние, например `Implementation #2 · Codex · gpt-5.1-codex · returns 1/3`, `Queued: folder busy (Fix cache keys)`, `Waiting for you: …`, `Needs attention: …`.
- Строка 5: бейдж Supervisor (цвет и время последней проверки), значки включённых гейтов, полоса заполнения контекста у сессии текущего этапа (берётся из карточки этой сессии на Kanban).
- На гейте: кнопки Approve & continue, Return… и Files.
- Кнопка Terminal выбирает вкладку текущего этапа и показывает док терминала. Клик по самой карточке только выделяет её и не открывает скрытый док (контракт `AGENTS.md`).

Рамка карточки: жёлтая — ждёт пользователя (`waiting_human`); красная — требует внимания (`needs_attention`); серая пунктирная — в очереди (`queued`).

### 5.4 Перетаскивание как команда

- Из To Do в колонку первого включённого этапа: Start.
- С гейта вправо: Approve & continue.
- Влево с гейта или из состояния Needs attention: диалог Return with comments, где целевой этап — колонка назначения.
- Внутри To Do: изменение порядка.
- Остальные перемещения запрещены; при отпускании карточки показывается короткое объяснение.

### 5.5 Панель деталей

Открывается справа, ширина меняется так же, как у `DetailsPanel`. Вкладки:

- **Overview** — лента попыток: этап, раунд, агент, модель, начало и конец, длительность, статус, вердикт, кем завершено, предупреждения. Внизу — действия, доступные в текущем состоянии (§6.6).
- **Files** — файлы задачи с предпросмотром Markdown (переиспользуй предпросмотр и редактор со страницы Git) и правкой там, где она разрешена (§7.5). Файлы `changes/*.diff` открываются как дифф.
- **Sessions** — сессии этапов и надзирателя с кнопками Terminal (если вкладка открыта), Open in Sessions и Resume.
- **Supervisor** — журнал проверок и кнопки Check now, Send to agent, Interrupt and send.
- **Settings** — те же поля, что в форме. Что можно менять во время работы — в §5.6.

### 5.6 Форма задачи

| Поле | Правила |
| --- | --- |
| Title | Обязательно, от 1 до 200 символов |
| Description (Markdown) | Обязательно; становится телом `TASK.md` |
| Folder | Абсолютный путь к существующей папке. Выбор из папок проектов в Sessions и Git или кнопка Choose… (нативный выбор папки, как на странице Workflow: `workflowAction` → `choose-directory`) |
| Plan, Implementation, Review | У Plan и Review есть переключатель Enabled. Агент: Claude Code или Codex. Модель: каталог плюс свой ID, как в Workflow. Флажок Pause for me after this stage |
| Max automatic returns | От 0 до 10, по умолчанию 3. Скрыто, если Review выключен |
| Supervisor | Enabled; агент; модель; интервал 10, 20, 30 или 60 минут; On alert: Notify или Hold after Implementation; Alert after N consecutive — от 1 до 5, по умолчанию 2 |
| Close terminals when done | По умолчанию включено |

Значение флажка Pause for me after this stage:

- Plan — пауза после готового плана;
- Implementation — пауза после каждого раунда, перед Review;
- Review — пауза перед Done после одобрения. Замечания ревьюера уходят исполнителю автоматически.

Кнопки формы: Save to To Do и Save & Start. Новая задача берёт последние использованные настройки. При самом первом запуске: Plan — Claude Code, Implementation — Codex, Review — Claude Code, модели по умолчанию агента, гейты после Plan и Review, надзиратель выключен.

Что можно менять, пока задача в работе: гейты, надзирателя, лимит возвратов и закрытие вкладок. Агента и модель — только у этапов, которые в этом прогоне ещё не начинались. Смена агента исполнителя действует со следующего раунда и начинает новую сессию. Название, описание и папку можно менять только в To Do.

## 6. Жизненный цикл

### 6.1 Статусы

- Прогон (`TaskRun.status`): `running`, `queued`, `waiting_human`, `needs_attention`, `completed`, `stopped`.
- Попытка (`StageAttempt.status`): `launching`, `running`, `waiting`, `done`, `failed`, `interrupted`, `superseded`.
- Причины ожидания (`TaskRun.wait.reason`) и их статусы:
  - `waiting_human`: `gate`, `hold`, `agent_waiting`, `agent_needs_input`, `no_app`;
  - `needs_attention`: `return_limit`, `session_closed`, `stage_changed_files`, `branch_changed`, `launch_failed`, `error`.

### 6.2 Переходы

| Событие | Условие | Результат |
| --- | --- | --- |
| Start | Задача в To Do, папка существует | Создаются прогон и папка задачи; запускается первый включённый этап |
| Старт Plan или Review | — | Промпт, запрос вкладки; попытка `launching`, после claim — `running` |
| Первый старт Implementation | Папка свободна | Блокировка папки, снимок базы, попытка |
| Первый старт Implementation | Папка занята | `queued`; старт сам, когда папка освободится, в порядке очереди |
| Конец хода | Файл этапа валиден, `status: done` | Попытка `done` → проверки (§6.4) → гейт, удержание или следующий этап |
| Конец хода | Файла нет, шапка невалидна или `status: needs_input` | Попытка `waiting`; прогон `waiting_human` с причиной `agent_waiting` или `agent_needs_input` |
| Review завершён | `approved` | Гейт после Review или `completed` |
| Review завершён | `changes_requested`, возвратов меньше лимита | `returns + 1`, раунд + 1, Implementation в той же сессии (§8.4) |
| Review завершён | `changes_requested`, лимит исчерпан | `needs_attention`, причина `return_limit` |
| Review завершён | `needs_input` | `waiting_human`, причина `agent_needs_input`: ревьюер ждёт ответа в терминале |
| Процесс агента завершился | Файл этапа готов | Как конец хода |
| Процесс агента завершился | Файла нет | Попытка `interrupted`; прогон `needs_attention`, причина `session_closed` |
| Approve | На гейте или удержании | Следующий включённый этап или `completed` |
| Return | На гейте или в `needs_attention`; цель — включённый этап не позже текущего; комментарий не пуст | Комментарий записывается в `HUMAN.md`, запускается цель (§6.5) |
| Stop | Прогон активен | Прогон уходит в `previousRuns`; вкладки закрываются (флажок в диалоге, по умолчанию да); блокировка снимается; карточка возвращается в To Do |
| Последний этап завершён без гейта и удержания | — | `completed`; блокировка снимается; вкладки закрываются по настройке |

### 6.3 Правило завершения этапа

Этап завершён, только когда выполнены все три условия:

1. После начала попытки пришло событие конца хода от CLI (хук Stop у Claude, `notify` у Codex) или процесс агента завершился.
2. Файл этапа существует, изменён после начала попытки, его шапка разбирается и в ней `status: done`.
3. Для Review: `verdict` равен `approved`, `changes_requested` или `needs_input`; при `changes_requested` в теле есть хотя бы одно замечание `[blocking]`.

Тишина в терминале никогда не считается завершением. Лишние события конца хода (например, служебные ходы Codex) только запускают повторную проверку.

Ручное завершение — кнопка Finish stage. Если файл есть, KlipRun принимает его: добавляет в шапку `completed_by: user`, а если шапки нет — создаёт её. Если файла нет, KlipRun создаёт его из последнего ответа агента (из события конца хода или из данных сессии). Для Review пользователь сам выбирает вердикт в диалоге.

Если хуки отключены в настройках агента, события конца хода не придут. Поэтому, если файл со `status: done` лежит больше 2 минут без события конца хода, карточка показывает подсказку и кнопку Finish stage.

### 6.4 Проверки после этапа

- **Plan и Review не должны менять файлы проекта.** KlipRun делает снимок до и после этапа; папка задачи в него не попадает благодаря exclude. Если файлы изменились — `needs_attention`, причина `stage_changed_files`, список путей и кнопки Restart stage и Continue anyway. Для Plan проверка пропускается, если папку в это время держит другая задача: её правки дали бы ложное срабатывание. Пропуск отмечается в попытке.
- **Implementation без изменений файлов** — не ошибка. Это предупреждение на карточке и строка в промпте ревьюера.
- **Смена ветки** во время Implementation или Review — `needs_attention`, причина `branch_changed`.
- После каждого раунда Implementation KlipRun пишет `changes/round-<n>.diff` (от базы до текущего состояния), а начиная со второго раунда — ещё и `changes/round-<n>-delta.diff` (от прошлого раунда до текущего). Размер файла диффа ограничен 2 МБ, при обрезке добавляется пометка.

### 6.5 Возвраты

- **Цель — Plan.** Текущий `PLAN.md` переносится в `history/PLAN-<k>.md`. Планировщик получает сообщение в своей сессии (§8.4). После нового плана раунды продолжают нумерацию, а счётчик `returns` обнуляется.
- **Цель — Implementation.** Новый раунд исполнителя в той же сессии. Промпт ссылается на последнюю запись `HUMAN.md` и на последний `REVIEW-<n>.md`, если он есть. Ручные возвраты не увеличивают `returns`.
- **Цель — Review.** Новая попытка ревью того же раунда с комментарием пользователя.

### 6.6 Действия пользователя

| Действие | Когда доступно | Что делает |
| --- | --- | --- |
| Approve & continue | Гейт или удержание | Конвейер идёт дальше. Необязательный комментарий записывается в `HUMAN.md` |
| Return… | Гейт или `needs_attention` | Возврат по §6.5 |
| Remind agent | `agent_waiting` | Отправляет во вкладку напоминание (§9.3) |
| Finish stage | Попытка `running` или `waiting` | Ручное завершение по §6.3 |
| Restart stage | Попытка в любом статусе, кроме `done` | Закрывает вкладку попытки и начинает новую попытку в новой сессии; частичный файл этапа уходит в `history/` |
| Resume session | `session_closed` или после перезапуска KlipRun | Открывает новую вкладку, возобновляет ту же сессию CLI и отправляет сообщение «продолжай» |
| Hold after this stage / Don't hold | Прогон `running` | Включает или снимает удержание после текущего этапа |
| Continue pipeline | После ручной работы | Варианты: Restart current stage with updated files или Continue to next stage |
| One more round / Accept as is | Причина `return_limit` | Ещё один раунд (лимит этого прогона +1) или считать ревью одобренным |
| Stop | Активный прогон | По §6.2 |
| Reopen | Done | Прогон уходит в `previousRuns`, карточка возвращается в To Do |
| Delete | To Do или Done | Удаляет задачу; флажок Also delete task folder, по умолчанию выключен |
| Archive | Done | Скрывает карточку с доски |

### 6.7 Перезапуск KlipRun и движка

- Процесс попытки жив (совпадают PID и время старта процесса) — движок продолжает читать события её вкладки.
- Процесс мёртв, файл этапа готов и есть событие конца хода — этап завершается. Иначе попытка `interrupted`, прогон `needs_attention` с причиной `session_closed` и кнопками Resume session и Restart stage.
- Запросы на вкладку, которые приложение не подтвердило, выдаются заново, когда приложение снова опрашивает статус.
- Таймер надзирателя восстанавливается по `lastCheckAt`.
- Отправка текста выполняется не больше одного раза. Приложение помнит выполненные `sendId`. Неподтверждённую отправку после перезапуска движок не повторяет, а показывает кнопку Remind agent.
- Сам по себе после перезапуска ничего не запускается заново.

## 7. Папка задачи и файлы

### 7.1 Расположение

Папка задачи — `<рабочая папка>/.kliprun/tasks/<slug>/`. При старте KlipRun дописывает строку `.kliprun/` в файл, путь к которому возвращает `git rev-parse --git-path info/exclude`, если такой строки там ещё нет. Этот путь корректен и для worktree. `.gitignore` не трогаем. Для папки без Git исключение не нужно.

Правила `slug`:

- название переводится в нижний регистр;
- кириллица транслитерируется;
- всё, кроме `[a-z0-9]`, заменяется на `-`, повторы схлопываются;
- длина — до 48 символов;
- при совпадении добавляется суффикс `-2`, `-3` и так далее.

Пример: `[ABC-123] Исправить редирект логина` → `abc-123-ispravit-redirekt-logina`.

### 7.2 Состав

| Путь | Кто пишет | Когда |
| --- | --- | --- |
| `TASK.md` | KlipRun | При старте прогона: название, описание, папка, ветка, агенты, модели, гейты |
| `PLAN.md` | Агент Plan | Этап Plan |
| `IMPLEMENTATION-<n>.md` | Агент Implementation | Раунд n |
| `REVIEW-<n>.md` | Агент Review | Раунд n |
| `HUMAN.md` | KlipRun из комментариев пользователя | Return, Approve с комментарием; только дописывается |
| `SUPERVISOR.md` | KlipRun из ответов надзирателя | Каждая проверка; только дописывается |
| `prompts/<NN>-<stage>[-<n>].md` | KlipRun | Перед каждой попыткой; NN — порядковый номер попытки в прогоне |
| `changes/round-<n>.diff`, `changes/round-<n>-delta.diff` | KlipRun | После раунда Implementation |
| `history/` | KlipRun | Прошлые версии `PLAN.md`, частичные файлы перезапущенных попыток, файлы прошлых прогонов в `history/run-<k>/` |

Состояние задачи (колонка, попытки, сессии, блокировка) хранится в базе KlipRun. Файлы — канал передачи между агентами и журнал для человека; ни агентам, ни пользователю не нужно знать про базу.

### 7.3 Шапки файлов этапов

Формат: первая строка `---`, затем строки `key: value`, затем закрывающая `---`. Текст после `#` в строке шапки считается комментарием. Неизвестные ключи игнорируются. Разбирает шапку маленький строгий парсер без YAML-зависимости. Ключи и значения шапки — на английском.

```markdown
---
kliprun: plan
status: done            # done или needs_input
---
```

- `IMPLEMENTATION-<n>.md`: `kliprun: implementation`, `round: <n>`, `status`.
- `REVIEW-<n>.md`: `kliprun: review`, `round: <n>`, `status`, `verdict` (`approved`, `changes_requested` или `needs_input`).

### 7.4 Структура тела

Структуру задают промпты (§9):

- `PLAN.md`: Goal; Acceptance criteria (чек-лист); Steps; Files likely to change; Verification; Risks and open questions.
- `IMPLEMENTATION-<n>.md`: Summary; Changes (файл — что и зачем); Commands run (команда → результат); Tests; Deviations from the plan; Review findings addressed (со второго раунда: `R-1` → как исправлено или почему нет); Open issues.
- `REVIEW-<n>.md`: Summary; Findings — строки вида `R-<k> [blocking] path:line — проблема → что сделать` или с пометкой `[suggestion]`; Verified (что проверено и как); Previous findings (со второго раунда: статус каждого прошлого `R-k`).

### 7.5 Правка файлов пользователем

Через API (§13) и вкладку Files:

- на гейте можно править файл только что завершённого этапа;
- `HUMAN.md` пополняется через комментарии (Return, Approve с комментарием);
- в остальное время файлы в интерфейсе только для чтения.

Пользователь может править файлы и в своём редакторе: следующий агент прочитает текущую версию.

## 8. Терминалы и сессии

### 8.1 Запуск этапа

Движок создаёт запрос на вкладку. Приложение получает его в `GET /api/orchestrator/status?host=desktop`, открывает `TerminalSession` и подтверждает PID запросом claim. Без приложения вкладку не открыть: этап ждёт с причиной `no_app` и сообщением `Open KlipRun to continue`, в фоновый режим он не переходит.

Команда собирается так же, как при ручном запуске New Claude или New Codex: путь к CLI, аргументы и модель берутся из Settings → Agents. К ним добавляются флаги KlipRun:

| | Claude Code | Codex |
| --- | --- | --- |
| Новая сессия | `--session-id <uuid>` | — (id приходит в событии `notify` и в заголовке вкладки, как сейчас) |
| Продолжение сессии | `--resume <uuid>` | `resume <id>` |
| Хук конца хода | `--settings` с хуком `Stop`, который запускает скрипт из папки запуска | `-c 'notify=["<скрипт>"]'` |
| Модель этапа | `--model <id>`, если задана | `--model <id>`, если задана |
| Значение по умолчанию, если пользователь не задал своё | `--permission-mode acceptEdits` | `--sandbox workspace-write` |
| Первое сообщение | `Read .kliprun/tasks/<slug>/prompts/<file> and follow it exactly.` | то же |

- Для этапов запрещены флаги `-p`/`--print` и `--output-format` у Claude, `exec` и `--json` у Codex.
- Флаг `-c notify=…` перекрывает `notify` пользователя. Если в `$CODEX_HOME/config.toml` (по умолчанию `~/.codex/config.toml`) задан `notify`, хук KlipRun после записи события вызывает исходную программу с тем же аргументом, иначе сломаются интеграции вроде Hermes.
- Сохрани существующий флаг `-c tui.terminal_title=["session-id"]` у Codex: по нему вкладка связывается с сессией сразу.
- Проверь на установленных версиях CLI, принимают ли `--resume` и `codex resume` начальное сообщение. Если нет — отправляй сообщение во вкладку после старта (§9.3).
- Папка запуска — `~/.kliprun_bun/orchestrator/launches/<launchId>/` с правами 0700. В ней лежат хук-скрипт, файлы событий `done-*.json` и `launch.json`. Каталог состояния задаётся `KLIPRUN_BUN_HOME`, как у Workflow.

### 8.2 Имя сессии

Формула: `<название задачи> · <Stage>[ #<раунд>] · <модель>`.

- Номер раунда показывается начиная со второго.
- Stage: `Plan`, `Implementation`, `Review` или `Supervisor`.
- Если у этапа модель по умолчанию агента, показывается фактическая модель из данных сессии, а пока её нет — имя агента.
- Название в имени вкладки обрезается до 60 символов, переводы строк заменяются пробелами.
- Завершённый этап получает префикс `✓ `.

Имя используется везде: во вкладке терминала, в карточке Kanban, в Office, Sessions, деталях сессии, Statistics и Usage, в уведомлениях. Реализация — один резолвер в движке, `orchestrator/sessionIndex.ts`:

- сессия связывается с задачей только при точном совпадении `sessionId` или PID вкладки (`attempt.pid` = `card.terminal.pid`);
- неоднозначные совпадения не разрешаются (правило `AGENTS.md`);
- резолвер применяется к ответам `BoardService` (доска, детали, `historyCards`) и к спискам сессий Statistics и Usage в момент ответа. Если хранилище кеширует заголовки, имя подменяется при чтении.

В `CardPayload` добавляется поле:

```ts
orchestrator?: { taskId: string; stage: StageKey | 'supervisor'; round: number; current: boolean; originalTitle: string };
```

На Kanban у такой сессии есть чип `Orchestrator · Plan`, который открывает задачу на странице Orchestrator (`/orchestrator?task=<id>`). Сессии прошлых этапов и проверки надзирателя показываются дочерними карточками сессии текущего этапа, а после Done — последней сессии задачи. Механизм `children` и `parent_id` уже есть.

### 8.3 Политика вкладок

- **Plan.** Вкладка остаётся с префиксом `✓` до Done или Stop. При возврате на Plan планировщик получает комментарии в этой же сессии.
- **Implementation.** Одна сессия на все раунды; доработки идут в неё.
- **Review.** Новая сессия в каждом раунде, чтобы ревьюер смотрел свежим взглядом. Вкладка прошлого раунда закрывается, когда стартует следующий.
- **Done.** При `closeTerminals: on_done` все вкладки задачи закрываются. Движок передаёт запрос в `closes`, приложение завершает процесс и убирает вкладку. Если приложения нет, движок останавливает группу процессов по PID, как это делает Workflow. Сессии остаются в истории, их можно возобновить из Sessions.
- **Фокус.** Автоматический переход этапа добавляет вкладку, но не выводит окно KlipRun на передний план и не забирает выбор у вкладки другой задачи. Новая вкладка становится выбранной, только если сейчас выбрана вкладка этой же задачи. Start, нажатый пользователем, показывает док и выбирает вкладку.
- KlipRun никогда не закрывает вкладки и не пишет во вкладки, которые открыл не оркестратор.

### 8.4 Продолжение сессии (доработка, возврат на Plan)

KlipRun пробует варианты по порядку:

1. Вкладка жива, последний ход закончен, пользователь не печатал в неё 10 секунд → отправить во вкладку одну строку со ссылкой на новый промпт (§9.3).
2. Вкладка закрыта → возобновить сессию в новой вкладке с той же строкой.
3. Агент или модель этапа сменились либо возобновление не удалось → новая сессия с первым сообщением.

События конца хода, пришедшие после отправки, относятся к новой попытке.

### 8.5 Ручная работа (takeover)

Приложение отслеживает ввод с клавиатуры во вкладках оркестратора, не меняя `vendor/SwiftTerm` (например, через `AccessibleTerminalView`).

1. Первый ввод во вкладку завершённого этапа → запрос `POST /visible/input`.
2. Если в это время идёт другой этап, движок отмечает `manualWork`, включает удержание после текущего этапа и показывает баннер с кнопкой Don't hold. Если ни один этап не идёт (карточка на гейте), движок только отмечает ручную работу.
3. Когда пользователь закончил, он нажимает Continue pipeline (§6.6).

## 9. Промпты

Шаблоны лежат в `engine/src/server/orchestrator/prompts.ts` и написаны по-английски. Перед каждой попыткой KlipRun записывает готовый промпт в `prompts/`. Подстановки обозначены `{name}`; строки с условием включаются, только когда условие выполнено.

### 9.1 Общий блок

```text
# KlipRun Orchestrator · {Stage}{, round n}
Task: {title}
Working folder: {directory}
Task folder: {taskDir} (relative to the working folder)

You are one stage of a pipeline: Plan → Implementation → Review. Agents and the user
exchange work through the files in the task folder. The user watches this terminal
and may write to you here.

Rules:
- Read the files listed below before you start. Entries in HUMAN.md come from the user
  and override earlier files.
- Do not commit, push, or create or switch branches. The user handles Git.
- If you are blocked or the task is ambiguous, ask the user here and wait for the answer.
- Write the files in the language of TASK.md. Keep front matter keys and values in English.
- You finish this stage by writing {outputFile} with `status: done` in its front matter.
  Write it as your last action, then end your turn with one short line.
  Use `status: needs_input` only together with a question to the user.
```

### 9.2 Блоки этапов

Plan:

```text
Read: TASK.md, HUMAN.md.
Investigate the code. You may run read-only commands (search, build, tests).
Do not modify project files outside the task folder.
Write {taskDir}/PLAN.md:
---
kliprun: plan
status: done
---
Sections: Goal; Acceptance criteria (checklist); Steps; Files likely to change;
Verification; Risks and open questions.
```

Условия для Plan:

- `HUMAN.md` упоминается, только если файл есть.
- При возврате на Plan добавляется строка: `The user returned the previous plan (history/PLAN-{k}.md). Address the latest entry in HUMAN.md.`

Implementation, раунд n:

```text
Read: TASK.md, PLAN.md (approved by the user — follow it), HUMAN.md, REVIEW-{n-1}.md.
Implement the change in the working folder and run the checks that prove it works.
In the task folder, write only {outputFile}.
Write {taskDir}/IMPLEMENTATION-{n}.md:
---
kliprun: implementation
round: {n}
status: done
---
Sections: Summary; Changes; Commands run; Tests; Deviations from the plan;
Review findings addressed; Open issues.
```

Условия для Implementation:

- `REVIEW-{n-1}.md` и раздел Review findings addressed — только при n > 1, со строкой `Fix every [blocking] finding in REVIEW-{n-1}.md; if you disagree with one, explain why.`
- Если этап Plan выключен, вместо `PLAN.md` пишется: `There is no separate plan: plan briefly yourself and describe the plan in Summary.`

Review, раунд n:

```text
Read: TASK.md, PLAN.md, IMPLEMENTATION-{n}.md, HUMAN.md, REVIEW-1.md … REVIEW-{n-1}.md.
Inspect the actual changes: changes/round-{n}.diff (everything since the task started)
and changes/round-{n}-delta.diff (this round), then open the changed files.
Run the checks you need. Do not modify project files outside the task folder:
you judge, you do not fix.
verdict: approved — the acceptance criteria are met and nothing blocks;
changes_requested — at least one [blocking] finding;
needs_input — you cannot decide without the user (ask here first).
Write {taskDir}/REVIEW-{n}.md:
---
kliprun: review
round: {n}
status: done
verdict: approved | changes_requested | needs_input
---
Sections: Summary; Findings (R-k [blocking|suggestion] path:line — problem → required change);
Verified; Previous findings.
```

Условия для Review:

- Прошлые `REVIEW-*.md`, файл `round-{n}-delta.diff` и раздел Previous findings — только при n > 1.
- Если исполнитель ничего не изменил, добавляется строка `KlipRun found no file changes in this round.`
- Без Git вместо диффов: `There is no Git repository: inspect the files listed in IMPLEMENTATION-{n}.md.`
- Если этап Plan выключен, критерии приёмки берутся из `TASK.md`.

### 9.3 Однострочные сообщения во вкладку

- Первое сообщение и продолжение: `Read {taskDir}/prompts/{file} and follow it exactly.`
- Доработка: `Review round {n-1} requested changes. Read {taskDir}/prompts/{file} and follow it exactly.`
- Возврат на Plan: `The user returned the plan with comments. Read {taskDir}/prompts/{file} and follow it exactly.`
- Remind agent: `KlipRun: this stage finishes only when you write {outputFile} with status: done (see {taskDir}/prompts/{file}). If you are blocked, ask the user here.`
- Resume после сбоя: `KlipRun restarted this session. Continue the stage: read {taskDir}/prompts/{file} and finish it.`
- Надзиратель: `Supervisor note ({time}): {suggestion} Details: {taskDir}/SUPERVISOR.md`

Текст отправляется как bracketed paste (`ESC[200~` … `ESC[201~`), затем Enter. Interrupt: сначала Esc, пауза 500 мс, потом текст.

## 10. Параллельность и блокировка папки

- Ключ блокировки — корень Git (через realpath), а для папки без Git — сама папка. Вложенные папки конфликтуют друг с другом.
- Задача берёт блокировку при первом старте Implementation и держит её до Done, Stop или удаления, включая гейты и возвраты на Plan. Иначе дифф задачи смешается с чужими правками.
- Если папка занята, задача получает статус `queued`, стоит в колонке Implementation с бейджем `Queued: folder busy (<задача-владелец>)` и стартует сама, когда папка освободится, в порядке очереди.
- Plan любых задач идёт параллельно. Надзиратель блокировку не берёт.
- Блокировки оркестратора и активные прогоны Workflow исключают друг друга: правило «один пишущий агент на папку» общее. В движке нужен общий реестр: старт Workflow проверяет блокировки оркестратора, и наоборот.
- Чистая рабочая копия не требуется. База — снимок дерева (`head` и `tree`) через временный индекс и `git add --all`, который учитывает `.gitignore` и exclude. Если объект дерева базы исчез после сборки мусора Git, дифф считается от `head` базы с предупреждением.
- Ручные правки пользователя во время Implementation и Review попадают в дифф задачи. Это ожидаемое поведение.

## 11. Надзиратель (Supervisor)

### 11.1 Когда проверяет

- Только на этапе Implementation и только пока попытка в статусе `running`: не на гейте и не в ожидании пользователя.
- Первая проверка — через один интервал после старта попытки, дальше — каждый интервал. Кнопка Check now запускает проверку вне расписания.
- Предпроверка без модели. Ключ активности складывается из снимка дерева, времени последнего события сессии исполнителя и числа его ходов. Если ключ не изменился с прошлой проверки, в журнал пишется `No activity for N min` со статусом `stuck`, а модель не вызывается.
- Не больше 24 проверок на одну попытку.

### 11.2 Как проверяет

- Фоновый запуск только для чтения через хост агента, как в `workflow/agentHost.ts`:
  - Claude: `claude -p --output-format stream-json --verbose --permission-mode plan [--model …]`;
  - Codex: `codex exec --json --sandbox read-only --skip-git-repo-check [--model …] -`.
- Тайм-аут — 5 минут, после него группа процессов останавливается.
- Промпт собирает KlipRun и передаёт через stdin:
  - `TASK.md`;
  - `PLAN.md`, до 30 КБ;
  - сводку диффа и дифф от базы, до 60 КБ;
  - последние ~30 сообщений и вызовов инструментов исполнителя (то же, что `SessionDetailPayload.messages`);
  - время с начала этапа, заполненность контекста и токены;
  - три последние записи `SUPERVISOR.md`.
- Ответ — JSON: `{"status":"on_track|drifting|stuck|off_plan","summary":"…","evidence":["…"],"suggestion":"…"}`. Разбор терпимый: ограды кода снимаются. Если разобрать не удалось, в журнал пишется `invalid supervisor output`, тревоги нет.

### 11.3 Что делает с результатом

- Дописывает в `SUPERVISOR.md` заголовок вида `## 2026-12-03 14:20 · drifting · Codex gpt-5.1-codex-mini · Implementation #1 (32 min)`, а под ним summary, evidence и suggestion.
- Бейдж: зелёный — `on_track`, жёлтый — `drifting` или `stuck`, красный — `off_plan`.
- Тревога — это `drifting`, `stuck` или `off_plan`. После `alertAfter` тревог подряд приходит уведомление. При `onAlert: hold` дополнительно включается удержание после Implementation.
- Надзиратель сам ничего не останавливает и сам ничего не пишет исполнителю.
- Кнопки на карточке: Send to agent (сообщение из §9.3), Interrupt and send, Check now, Dismiss.
- Сессии надзирателя тоже появятся в хранилищах Claude и Codex. Они получают имя `… · Supervisor · <модель>` и показываются на Kanban дочерними карточками исполнителя.

## 12. Модель данных

### 12.1 Типы: `engine/src/shared/orchestrator.ts`

```ts
export type StageKey = 'plan' | 'implementation' | 'review';
export const STAGES: readonly StageKey[] = ['plan', 'implementation', 'review'];
export type OrchestratorAgent = 'claude' | 'codex'; // фаза 4: 'opencode' | 'antigravity'

export interface StageConfig { enabled: boolean; agent: OrchestratorAgent; model: string; pauseAfter: boolean }
export type SupervisorStatus = 'on_track' | 'drifting' | 'stuck' | 'off_plan';
export interface SupervisorConfig {
  enabled: boolean; agent: OrchestratorAgent; model: string;
  intervalMin: 10 | 20 | 30 | 60; onAlert: 'notify' | 'hold'; alertAfter: number; // 1..5
}
export interface OrchestratorTask {
  id: string; slug: string; title: string; description: string; directory: string;
  stages: Record<StageKey, StageConfig>;             // implementation.enabled всегда true
  maxReturns: number; supervisor: SupervisorConfig; closeTerminals: 'on_done' | 'never';
  order: number; archived: boolean; createdAt: number; updatedAt: number; revision: number;
  run: TaskRun | null; previousRuns: TaskRun[];      // хранить не больше 10 прошлых прогонов
}
export type RunStatus = 'running' | 'queued' | 'waiting_human' | 'needs_attention' | 'completed' | 'stopped';
export type WaitReason =
  | 'gate' | 'hold' | 'agent_waiting' | 'agent_needs_input' | 'no_app'
  | 'return_limit' | 'session_closed' | 'stage_changed_files' | 'branch_changed' | 'launch_failed' | 'error';
export type AttemptStatus = 'launching' | 'running' | 'waiting' | 'done' | 'failed' | 'interrupted' | 'superseded';
export interface TreeSnapshot { head: string; tree: string; branch: string; at: number }
export interface StageAttempt {
  id: string; stage: StageKey; round: number; agent: OrchestratorAgent; model: string;
  status: AttemptStatus; startedAt: number; finishedAt?: number; completedBy?: 'agent' | 'user';
  launchId: string; promptFile: string; outputFile: string;
  verdict?: 'approved' | 'changes_requested' | 'needs_input';
  sessionId?: string; pid?: number; processStamp?: string;
  turnEnds: number; lastTurnEndAt?: number; error?: string; warnings: string[];
  before?: TreeSnapshot; after?: TreeSnapshot;
}
export interface TaskRun {
  id: string; startedAt: number; finishedAt?: number; status: RunStatus;
  stage: StageKey | null;
  wait?: { reason: WaitReason; message: string; since: number };
  hold: { source: 'user' | 'manual_work' | 'supervisor'; since: number } | null;
  manualWork?: { stage: StageKey; since: number };
  returns: number; attempts: StageAttempt[];
  folder: { key: string; root?: string; branch?: string; baseline?: TreeSnapshot; lockedAt?: number; queuedAt?: number };
  supervisor: { lastCheckAt?: number; activityKey?: string; lastStatus?: SupervisorStatus; consecutiveAlerts: number; checks: number };
}
export type OrchestratorColumn = 'todo' | 'plan' | 'implementation' | 'review' | 'done';
```

В этом же файле: проверка задачи (§5.6), вычисление колонки, `slug`, разбор шапок и формула имени сессии.

### 12.2 Колонка

- Прогона нет или он `stopped` → `todo`.
- Прогон `completed` → `done`.
- Иначе колонка равна `run.stage`; задача в `queued` стоит в колонке своего этапа.
- Статусы `waiting_human`, `needs_attention`, `queued`, удержание и состояние `Agent needs you` меняют только вид карточки. `Agent needs you` вычисляется из сессии этапа на Kanban: например, она в Needs attention, потому что агент ждёт разрешения на команду.

### 12.3 Хранение

- Файл `~/.kliprun_bun/orchestrator.sqlite3`; каталог задаётся через `KLIPRUN_BUN_HOME`, как для `workflows.sqlite3`.
- Таблица `tasks(id TEXT PRIMARY KEY, data TEXT NOT NULL)`.
- Таблица `ui(key TEXT PRIMARY KEY, data TEXT NOT NULL)`: выбор, ширина панелей, последние настройки формы.
- WAL, файл с правами 0600, каталог 0700 — как у `WorkflowStore`.
- Каждое изменение задачи увеличивает `revision`; запись с устаревшей `revision` отклоняется.
- Файлы в папке задачи и в папке запуска пишутся атомарно (временный файл, затем rename), как `record()` в `workflow/agents.ts`.

## 13. API

Все маршруты лежат под `/api/orchestrator` и защищены так же, как остальной движок: только loopback и токен приложения. Дополнительно — те же правила, что у маршрутов Workflow:

- `Cache-Control: no-store`;
- для запросов, кроме GET, — только same-origin и `application/json`;
- тело запроса — до 2 МБ;
- ошибки возвращаются как `{error}` с кодом 400 или 409.

| Метод и путь | Назначение |
| --- | --- |
| `GET /` | Задачи с вычисленной колонкой и видом карточки, позиции в очереди, сессии этапов, состояние надзирателя; выбор UI |
| `GET /models` | Каталог моделей Claude и Codex, как `/api/workflows/models` |
| `POST /tasks` | Создать или изменить задачу `{task, revision}` с проверкой полей (§5.6) и правил изменения во время работы |
| `POST /tasks/:id/:action` | Действия `start`, `approve {comment?}`, `return {target, comment}`, `remind`, `finish-stage {verdict?}`, `restart-stage`, `resume-session`, `hold {on}`, `continue {mode}`, `one-more-round`, `accept-as-is`, `stop {closeTerminals}`, `reopen`, `delete {deleteFolder}`, `archive`, `reorder {order}`. В теле передаётся `runId`; если он устарел — ответ 409 |
| `POST /tasks/:id/supervisor/:action` | `check`, `send {interrupt}`, `dismiss` |
| `GET /tasks/:id/files` | Список файлов задачи |
| `GET /tasks/:id/files/*` | Содержимое файла, до 2 МБ |
| `PUT /tasks/:id/files/*` | Запись по правилам §7.5 |
| `GET /status?host=desktop` | Для приложения: `launches`, `sends`, `closes`, `renames`, `notices`, `revision`. Запрос заодно служит сигналом, что приложение запущено |
| `POST /visible/claim {launchId, pid}`, `POST /visible/reject {launchId, reason}` | Подтверждение или отказ открыть вкладку, как у Workflow |
| `POST /visible/sent {sendId, ok, reason?}` | Результат отправки текста |
| `POST /visible/input {launchId}` | Ввод пользователя во вкладку завершённого этапа |
| `POST /visible/session {launchId, sessionId}` | Id сессии Codex из заголовка вкладки; необязательный источник |

Пути файлов принимаются только по белому списку:

- `TASK.md`, `PLAN.md`, `HUMAN.md`, `SUPERVISOR.md`;
- `IMPLEMENTATION-<n>.md`, `REVIEW-<n>.md`, где n — от 1 до 3 цифр;
- `prompts/<имя>.md`;
- `changes/round-<n>.diff`, `changes/round-<n>-delta.diff`;
- файлы внутри `history/`.

Пути без `..`; после realpath путь обязан оставаться внутри папки задачи.

## 14. Уведомления

Уведомления идут через существующие `PopupNotifications`, как у Workflow. Движок отдаёт `notices` со стабильным id, приложение показывает каждое один раз, клик открывает `/orchestrator` с выбранной задачей.

| Событие | Текст |
| --- | --- |
| Гейт | `<title> · Plan ready for review` (для Implementation и Review — так же) |
| Агент ждёт | `<title> · Implementation is waiting for you` |
| Требуется внимание | `<title> · Review needs attention: <reason>` |
| Исчерпан лимит возвратов | `<title> · Review still requests changes after <N> rounds` (N — число раундов) |
| Тревога надзирателя | `<title> · Supervisor: drifting` |
| Done | `<title> · Done` |

Автоматический возврат из Review в Implementation уведомления не создаёт.

## 15. Карта изменений

Engine:

- `engine/src/shared/orchestrator.ts` — типы и функции из §12.1.
- `engine/src/server/orchestrator/`:
  - `store.ts`;
  - `taskFolder.ts` — папка, exclude, файлы, история, диффы;
  - `prompts.ts`;
  - `snapshots.ts`;
  - `launcher.ts` — запросы вкладок, отправка текста, закрытие;
  - `turnEvents.ts` — события хуков;
  - `runner.ts` — машина состояний, блокировки, очередь, восстановление;
  - `supervisor.ts`;
  - `sessionIndex.ts`;
  - `routes.ts`.
- `engine/src/server/index.ts` — подключение модуля и общий реестр пишущих агентов на папку для Workflow и оркестратора.
- `BoardService` и списки сессий Statistics и Usage — резолвер имён, поле `CardPayload.orchestrator`, дочерние карточки.
- При необходимости — общий модуль `engine/src/server/agentRuntime/` (§2.1).

Web:

- `engine/src/client/src/orchestrator/` — страница, доска, карточка, форма, панель деталей, `useOrchestrator`, стили.
- `App.tsx` — маршрут и кнопка в панели.
- `components/SessionCard.tsx` — чип Orchestrator.
- `ShortcutHelp.tsx`, `webMenu.ts`.

macOS:

- Обобщить `openWorkflowTerminal` и `AgentLaunch.workflow` для запусков оркестратора: проверка запроса, имя вкладки, флаги из Settings → Agents.
- `DesktopStore`: опрос `/api/orchestrator/status`, вкладки по `launchId`, обработка `sends`, `closes`, `renames`, уведомления, `showPage("/orchestrator")`.
- `TerminalSession`: отправка текста, время последнего ввода, сообщение о вводе во вкладку завершённого этапа.
- `DesktopCommands.swift` — меню и горячие клавиши.

Docs:

- `README.md` — раздел Orchestrator. Там же написать, что для работы без присмотра нужно разрешить команды в настройках самого агента.
- `CHANGELOG.md`.
- `AGENTS.md`:
  - контракт: оркестратор — второй случай, когда приложение само открывает вкладки; этап оркестратора завершается по хуку конца хода плюс файлу этапа;
  - строки в таблице Where to work.
- `docs/screenshots/` — фикстура, скриншоты и README.

## 16. Проверка

### 16.1 Автотесты движка: `cd engine && bun run test`

- Шапки файлов: валидные и невалидные, комментарии, неизвестные ключи.
- `slug`: кириллица, спецсимволы, длина, коллизии.
- Колонка и вид карточки для всех статусов.
- Машина состояний на фейковом запуске и фейковых часах:
  - основной путь;
  - гейты, в том числе включённые во время работы;
  - вопрос агента и `needs_input`;
  - автовозврат и лимит;
  - ручные возвраты на каждый этап;
  - Finish stage, Restart stage, Stop, Reopen;
  - ручная работа и удержание;
  - очередь и блокировка: две задачи в одной папке, Plan идёт параллельно;
  - Workflow и оркестратор на одной папке.
- Снимки и диффы на одноразовых Git-репозиториях:
  - база с незакоммиченными правками;
  - новые файлы;
  - `.kliprun/` не попадает в снимок;
  - проверка Plan и Review на изменение файлов;
  - смена ветки;
  - папка без Git.
- Восстановление: перезапуск движка при живом и мёртвом процессе; события хука, пришедшие без движка.
- Надзиратель: расписание, предпроверка без модели, `alertAfter`, `hold`, восстановление по `lastCheckAt`, разбор ответа.
- Резолвер имён: точные совпадения по `sessionId` и PID, отказ при неоднозначности.
- API: валидация, `revision` и `runId`, белый список путей, запрет записи вне гейта, cross-origin.
- Сквозной тест с фейковым CLI. Скрипт пишет файл этапа и вызывает хук. Задача должна пройти Plan → Implementation → Review (`changes_requested`) → Implementation → Review (`approved`) → Done.
- Тесты Workflow проходят без изменений.

### 16.2 Web

- Юнит-тесты карточки, формы (валидация, последние настройки) и правил перетаскивания.
- Фикстура: вымышленные задачи в `docs/screenshots/mock-api.json` и ответы `/api/orchestrator*` в `docs/screenshots/preview.ts`.
- Проверка в Playwright по образцу `scripts/*.test.js`: окна 1440×900, 900×650 и 500×660, тёмная и светлая темы. Скриншоты для проверки сохраняются в `/private/tmp`.
- В репозиторий попадают `docs/screenshots/orchestrator.png` и `docs/screenshots/orchestrator-details.png`, снятые только на фикстуре.

### 16.3 macOS: `zsh scripts/test.sh`

- Сборка команды запуска: кавычки, хуки, флаги пользователя, запрещённые флаги, имя вкладки и префикс `✓`.
- Правила отправки текста: чужая вкладка, недавний ввод, Interrupt.
- Определение ввода во вкладку завершённого этапа.

### 16.4 Живая приёмка (обязательна)

Проводится с настоящими Claude Code и Codex в одноразовом Git-репозитории, а не в проектах пользователя. Перед первым живым запуском предупреди пользователя: прогоны тратят его лимиты. Не трогай и не закрывай уже запущенных агентов пользователя.

1. Основной путь с гейтами после Plan и Review: правка `PLAN.md` на гейте; имена во вкладках, на Kanban, в Office и Sessions; файлы задачи и диффы; закрытие вкладок на Done.
2. Доработка: ревьюер просит изменения, сообщение уходит в ту же вкладку исполнителя, раунд 2 заканчивается вердиктом `approved`.
3. Неясная задача: Plan задаёт вопрос в терминале, карточка показывает Waiting for you, после ответа план завершается.
4. Ввод во вкладку Plan во время Implementation включает удержание; Continue pipeline продолжает конвейер.
5. Закрыть вкладку исполнителя посреди этапа, затем Resume session.
6. Выйти из KlipRun посреди этапа и запустить снова: состояние корректно, Resume работает.
7. Две задачи в одном репозитории: вторая стоит в очереди до Done первой, а её Plan идёт параллельно.
8. Исчерпан лимит возвратов: доступны три варианта действий.
9. Надзиратель (фаза 3): Check now при нормальной работе даёт `on_track`. Пользователь в терминале уводит исполнителя от плана — надзиратель возвращает `drifting` или `off_plan`, приходит уведомление, Send to agent отправляет заметку.

Результаты записываются в файл исполнения: что проверено, версии CLI, что не сработало.

### 16.5 Перед сдачей

- `git diff --check` и просмотр итогового диффа.
- `zsh scripts/build.sh`.
- Если менялась упаковка — `codesign --verify --deep --strict dist/KlipRun.app`.
- Версию не повышать: релиз — отдельная задача.

## 17. Фазы

### Фаза 1 — движок

1. Вынести переиспользуемые части Workflow (§2.1), не меняя его поведение.
2. `shared/orchestrator.ts`, хранилище, папка задачи, промпты, снимки и диффы.
3. Запуск вкладок, события конца хода, машина состояний, блокировки, восстановление.
4. API, `status` для приложения, резолвер имён и изменения в `BoardService`.

Фаза готова, когда тесты из §16.1 зелёные, сквозной тест с фейковым CLI проходит, а тесты Workflow не менялись.

### Фаза 2 — приложение и доска

1. macOS: запуск вкладок, имена и префикс `✓`, отправка текста, закрытие, ручная работа, уведомления, навигация и горячие клавиши.
2. Web: страница, карточка, форма, панель деталей, файлы, перетаскивание, чип и дочерние карточки на Kanban.
3. Фикстура, Playwright, скриншоты; README, CHANGELOG, AGENTS.md.
4. Живая приёмка, сценарии 1–8.

Фаза готова, когда выполнены пункты §16.2–16.5 и сценарии 1–8 прошли.

### Фаза 3 — надзиратель

Расписание и предпроверка, фоновые запуски только для чтения, `SUPERVISOR.md`, бейджи, уведомления, кнопки, имена и вложенность сессий надзирателя.

Фаза готова, когда тесты надзирателя зелёные и сценарий 9 прошёл.

### Фаза 4 — не входит в эту задачу

- OpenCode и Antigravity: конец хода через плагин OpenCode (`session.idle`) или по данным хранилищ, которые KlipRun уже читает.
- Фоновый режим этапов.
- Git worktree и отдельная ветка на задачу.
- Действия в Done: commit, push, PR.
- Пресеты агентов, вложения, приоритеты.
- Поле `return_to: plan` в вердикте.
- Проверка лимитов провайдера перед этапом.
- Автоматическая отправка заметок надзирателя.

## 18. Крайние случаи

| Ситуация | Поведение |
| --- | --- |
| Агент ждёт разрешения на команду | Этап идёт дальше; карточка показывает `Agent needs you` по состоянию сессии на Kanban |
| CLI не установлен или не выполнен вход | Ошибка видна во вкладке; процесс завершается, задача получает `session_closed` с причиной |
| Приложение закрыто | Этап ждёт с причиной `no_app`; в фоновый режим не переходит |
| Шапка файла этапа невалидна | `agent_waiting` с точной причиной; кнопки Remind agent и Finish stage |
| Хуки отключены в настройках агента | Подсказка и Finish stage через 2 минуты после файла со `status: done` (§6.3) |
| Пользователь удалил папку задачи | При следующем действии KlipRun пересоздаёт `TASK.md` из базы; без файла этапа этап не завершён |
| Пользователь правит файлы проекта во время Review | `stage_changed_files`; кнопки Restart stage и Continue anyway |
| Codex-сессию нельзя сопоставить однозначно | Имя не подменяется, пока не будет точного совпадения |
| Plan выключен | Start ведёт сразу в Implementation; промпт исполнителя без `PLAN.md` (§9.2) |
| Review выключен | После Implementation — гейт или Done; `maxReturns` не используется |
| Папка без Git | Нет снимков, диффов и проверки изменений; блокировка — по папке; ревьюер смотрит файлы из `IMPLEMENTATION-<n>.md` |
| Задача-владелец папки долго стоит на гейте | Остальные задачи этой папки ждут в очереди; это известное ограничение до worktree в фазе 4 |
| Одновременно идёт много задач | Вкладки не забирают фокус (§8.3) |

## 19. Правила для исполнителя

- Соблюдай `AGENTS.md`:
  - постоянные надписи — по-английски;
  - API — только на loopback и с токеном;
  - выбор карточки не открывает скрытый док терминала;
  - вкладки сопоставляются с сессиями только по процессу;
  - `vendor/SwiftTerm` не переформатировать;
  - скриншоты — только на фикстуре.
- Коммиты, push, PR и релиз — только с явного разрешения пользователя в чате.
- Агентов запускай только в одноразовых проектах. Не завершай процессы агентов, которые запустил не ты.
- Не меняй поведение страницы Workflow. Если вынос общего кода требует менять её тесты, остановись и спроси.
- Пользовательский текст не подставляется в команды оболочки без экранирования. Заголовки и пути в аргументах запуска экранируются так же, как сейчас в `AgentLaunch`.
- Любые отклонения от документа записывай в файл исполнения и сообщай пользователю.
