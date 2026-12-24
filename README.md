# Bitrix Best Practice

Набор "best practices" для разработки на **1С-Битрикс** и **Битрикс24**, заточенный под работу с AI-агентами. Это не официальная документация Битрикс — здесь операционные правила: как писать, ревьюить и принимать решения в коде.

Официальная документация по продукту:
- [docs.1c-bitrix.ru](https://docs.1c-bitrix.ru/) — официальная документация "1С-Битрикс: Управление сайтом".
- [apidocs.bitrix24.ru](https://apidocs.bitrix24.ru/) — REST документация "Битрикс24".

## Skills

Примеры и правила поставляются как скиллы для AI-агентов.
Каждый skill — маршрутизатор: он помогает агенту понять, какой rule-файл открыть для задачи, эффективно используя токены и контекст.

Каталог:
- **`bitrix-best-practice-core`** — работа с базовыми сущностями продукта (контроллеры, роутинг, конфигурация и т.д.).
- **`bitrix-best-practice-sql`** — работы с базами данных и ORM.

## Установка плагина

### В чате

Просто скажите агенту:
```txt
Установи плагин из https://github.com/bitrix-tools/best-practice.
```

### Codex CLI

В версиях CLI с поддержкой `plugin add`:

```bash
codex plugin marketplace add https://github.com/bitrix-tools/best-practice
codex plugin add bitrix-best-practice@bitrix-best-practice
codex plugin list
```

### Claude Code

```bash
claude plugin marketplace add https://github.com/bitrix-tools/best-practice
claude plugin install bitrix-best-practice@bitrix-best-practice --scope project
claude plugin list
```

Для установки пользователю замени `--scope project` на `--scope user`.

### Cursor

Cursor поддерживает корневой `plugin.json` стандарта Agent Plugins. Попросите агента [установить через чат](#в-чате).

Через интерфейс установка выполняется: `Customize` -> `Plugins` -> `From GitHub Repository`

## Установка скиллов


Если ваш harness не поддерживает плагины, то можно установить скиллы через CLI инструмент `skills`:
```bash
npx skills add bitrix-tools/best-practice
```

Для конкретного агента добавь опцию `--agent`:
```bash
npx skills add bitrix-tools/best-practice --agent cursor
```

Для установки пользователю добавь `--global` и используй тот же флаг при проверке списка. Устанавливай одним способом для каждого harness, чтобы избежать дубликатов.

## Проверка маршрутизации скиллов

Нужны POSIX-совместимая среда с `/bin/sh`, Node.js 22.22.2 из ветки 22 LTS и установленный `codex` в `PATH`. Для входа через ChatGPT выполни `codex login` с файловым хранилищем авторизации CLI (`cli_auth_credentials_store = "file"`).

```bash
npm ci
npm run eval:routing
```

Для прогона одного сценария используй его `description`. Результаты всего прогона можно сохранить флагом `--output`. Promptfoo отсчитывает относительные пути от каталога запуска.

```bash
npm run eval:routing -- --filter-pattern '^core-loader$'
npm run eval:routing -- --output /tmp/bitrix-routing-results.json
```

Встроенный провайдер Promptfoo `openai:codex-app-server` создаёт отдельную временную сессию Codex с режимом read-only для каждого запроса. Во временную рабочую папку копируются скиллы из текущего checkout. Отдельные `HOME` и `CODEX_HOME` изолируют пользовательские скиллы и настройки. Для входа через ChatGPT Codex использует символические ссылки на исходный файл авторизации и его блокировку. Прогон обращается к модели для каждого сценария и расходует лимит Codex.

Проверка засчитывает чтение `SKILL.md` или rule-файла, если в выводе команды есть уникальная строка из этого файла. Если `cat` вывел файл, а следующая команда завершилась с ошибкой, чтение всё равно засчитывается. Одного пути к файлу или упоминания в ответе модели недостаточно.

В `evals/routing/` добавляй сценарии Core в `core.yaml`, SQL — в `sql.yaml`, а задачи вне области обоих скиллов — в `unrelated.yaml`. Задай уникальный `description`, напиши обычный запрос в `vars.task` и укажи пути от корня репозитория в `metadata.required` и `metadata.forbidden`. Для задачи вне области обоих скиллов используй `required: []` и `forbidden: "*"`. Перед прогоном проверка покрытия требует хотя бы один сценарий с каждым rule-файлом в `required`.
