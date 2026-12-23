# Agent / Background Jobs

## Boundaries

- Этот файл покрывает периодические агенты через `CAgent` (`AddAgent`, `GetList`, `RemoveAgent`, `Update`), контракт функции агента, запуск на хитах и через cron, а также штатные фоновые задачи `Application::addBackgroundJob()`.
- Этот файл помогает выбрать между агентом, фоновой задачей текущего запроса, CLI/cron-скриптом и очередью сообщений, когда нужен отложенный или регулярный PHP-код вне синхронного ответа пользователю.
- Этот файл не описывает прикладные `Bitrix\Main\Command\CommandInterface`-команды: у них нет встроенной регистрации, расписания или очереди; за lifecycle команды переходи в [command.md](command.md).
- Этот файл не описывает хранение progress/checkpoint и постоянной конфигурации как отдельные API; за выбором storage переходи в [persistent-storage.md](persistent-storage.md) и [option.md](option.md), за логированием — в [logger.md](logger.md).

## Rules

- Используй `CAgent` для регулярной или поэтапной работы по расписанию: запись в БД хранит код вызова, интервал, тип (периодический / непериодический) и время следующего запуска.
- Регистрируй агент через `CAgent::AddAgent($name, $module = '', $period = 'N', $interval = 86400, $datecheck = '', $active = 'Y', $next_exec = '', $sort = 100, $user_id = false, $existError = true)` после подключения ядра, обычно в установщике модуля. Метод возвращает ID агента или `false` при ошибке.
- Передавай module id своего модуля во втором аргументе, чтобы ядро подключило модуль перед вызовом; размещай callable в коде модуля, а не в `init.php`, если это новый код.
- Задавай `$period = 'N'` как default для обычного «через интервал после завершения»; `$period = 'Y'` — только когда нужен периодический отсчёт от ранее запланированного `next_exec` (в админке: «точно в указанное время»).
- Указывай `$interval` в секундах осознанно; пустой `$next_exec` делает агент доступным при ближайшей проверке, иначе передавай дату через `ConvertTimeStamp($timestamp, 'FULL')`.
- Соблюдай контракт функции агента: верни ту же строку вызова (или обновлённую с параметрами), чтобы перепланировать запуск; верни пустую строку, `null` или `false`, чтобы удалить агент. Без осмысленного return агент пропадёт из списка.
- Допустимо вернуть `Bitrix\Main\Type\Callback` вместо строки, если в установленной версии главного модуля этот тип поддерживается; тогда следующий запуск хранится как callback без `eval()`-строки в БД.
- Чтобы разово изменить паузу до следующего запуска, присвой секунды в глобальную `$pPERIOD` (или `$GLOBALS['pPERIOD']`) внутри функции агента; это не заменяет постоянный `AGENT_INTERVAL` в записи.
- Ищи существующего агента через `CAgent::GetList($arOrder, $arFilter)` с точным фильтром `=NAME` (ключ `NAME` ищет по `LIKE`); меняй поля вроде `AGENT_INTERVAL` через `CAgent::Update($id, $arFields)`.
- Снимай агент через `CAgent::RemoveAgent($name, $module, $user_id = false)` с тем же кодом вызова, module id и user id, что при регистрации; при пустом `$module` метод ищет только агентов без модуля.
- Регистрируй агенты модуля при установке и снимай при удалении симметрично. Учитывай, что `ModuleManager::unRegisterModule()` уже вызывает `CAgent::RemoveModuleAgents()` для всех агентов модуля — не полагайся на «забытый» агент чужого или глобального кода.
- Учитывай режим запуска: по умолчанию проверка агентов идёт на хитах (после ответа, через фоновые задачи запроса). Долгую или тяжёлую работу не держи в синхронной части пользовательского запроса и не рассчитывай на точную секунду запуска при низкой посещаемости.
- Для продакшена с нерегулярным трафиком предпочитай запуск через cron (`agents_use_crontab` / `check_agents` / `cron_events.php` по документации главного модуля), а не только хиты.
- При включённом разделении (`agents_use_crontab = Y` или `BX_CRONTAB_SUPPORT`) обычный хит выполняет периодические агенты, а скрипт с `BX_CRONTAB = true` — непериодические; проектируй тип агента осознанно под выбранный режим.
- Делай работу агента идемпотентной и безопасной к повторному входу: один и тот же шаг можно выполнить повторно без порчи данных.
- Ограничивай объём одного прохода батчем с верхней границей; сохраняй прогресс между запусками, чтобы оборванный по таймауту проход мог продолжиться.
- Для progress/checkpoint между запусками используй временный server-side state по [persistent-storage.md](persistent-storage.md); постоянные настройки расписания и feature flags оставляй в [option.md](option.md), не складывай chatty operational cursor в `Option`.
- Не полагайся на отсрочку повторной проверки выбранных агентов (~600 секунд) как на полноценный distributed lock: при работе дольше этого окна возможны пересечения. Добавляй явную блокировку или skip overlapping run на уровне задачи.
- Логируй ожидаемые отказы и не глотай исключения молча: необработанное исключение сохраняет запись агента и откладывает повтор примерно на 600 секунд, а функция, которая падает на одних и тех же данных, будет крутиться каждые ~10 минут. Ожидаемую ошибку обработай внутри функции и верни строку следующего вызова.
- Не авторизуй пользователя через `authorize()` внутри агента: перед вызовом ядро обнуляет `$USER`. Передавай нужный user id в код вызова или читай его из своих данных; даты считай по времени сервера (`CTimeZone` на время агента отключён).
- Для разовой работы сразу после ответа текущего HTTP-запроса используй `Application::getInstance()->addBackgroundJob($job, $args = [], $priority = Application::JOB_PRIORITY_NORMAL)`, а не агент. Фоновая задача живёт только в памяти текущего процесса, не переживает `exit`/`die` без эпилога и не даёт автоматических повторов.
- Если нужны сохранение между запросами, ретраи при ошибке и ограничение нагрузки по многим независимым заданиям, предпочитай очередь сообщений главного модуля (`Bitrix\Main\Messenger`, при доступной версии) или отдельный CLI/cron-скрипт; не имитируй полноценную очередь бесконечным агентом без прогресса и backpressure.
- Не выдумывай сторонние «job runner» API: опирайся на `CAgent`, `Application::addBackgroundJob()` и документированный messenger/CLI path проекта.

## Decision Guide

- Регулярный или поэтапный запуск по расписанию → `CAgent`.
- Одно действие после ответа в том же запросе без хранения и ретраев → `addBackgroundJob()`.
- Много независимых заданий с повторами и бэкоффом → очередь сообщений (если версия `main` и конфигурация проекта это поддерживают) или внешний worker/CLI.
- Тяжёлый ночной/регламентный прогон с собственным расписанием ОС → CLI/cron-скрипт, который поднимает ядро и вызывает сервис напрямую; агент здесь optional только как тонкий триггер.
- Нужен вызываемый прикладной контракт операции без расписания → [command.md](command.md), а агент/job лишь вызывают эту операцию.

## Related Rules

- [command.md](command.md) — прикладная операция с `run(): Result` без встроенного расписания.
- [persistent-storage.md](persistent-storage.md) — progress, checkpoint и другой временный runtime-state между запусками.
- [option.md](option.md) — постоянные настройки интервала, feature flags и политики модуля.
- [logger.md](logger.md) — структурированное логирование отказов агента и фоновых задач.

## Example 1

Показывает: контракт функции агента и регистрацию при установке модуля.
Почему это good pattern: функция возвращает тот же вызов для перепланирования, а пустая строка явно снимает агент; module id подключает код до запуска.

```php
namespace Vendor\Example\Infrastructure\Agent;

final class SyncCatalogAgent
{
	public static function run(): string
	{
		$hasMore = (new CatalogSyncService())->processBatch(100);
		if (!$hasMore)
		{
			// Работа закончена — удалить агент из списка.
			return '';
		}

		return __METHOD__ . '();';
	}
}
```

Регистрация в установщике модуля `vendor.example`:

```php
use Bitrix\Main\ModuleManager;

// ... после RegisterModule / установки таблиц
CAgent::AddAgent(
	'Vendor\\Example\\Infrastructure\\Agent\\SyncCatalogAgent::run();',
	'vendor.example',
	'N',
	3600,
	'',
	'Y',
	'',
	100,
	false,
	false, // вернуть ID существующего агента без ошибки при повторной установке
);
```

Снятие при удалении модуля (дополнительно к автоматическому `RemoveModuleAgents` при `unRegisterModule`):

```php
CAgent::RemoveAgent(
	'Vendor\\Example\\Infrastructure\\Agent\\SyncCatalogAgent::run();',
	'vendor.example',
);
```

Регистрируй строку вызова без ведущего `\`: после первого запуска `__METHOD__` тоже без ведущего слеша, и поиск по точному `NAME` должен совпадать.

## Example 2

Плохо: вся тяжёлая синхронизация в action контроллера до ответа пользователю.

```php
public function syncAction(): array
{
	(new CatalogSyncService())->processAll(); // долго блокирует hit

	return ['status' => 'ok'];
}
```

Хорошо: ответ сразу, а разовая работа — в фоновой задаче текущего запроса; длительный регулярный прогон — отдельный агент или CLI.

```php
use Bitrix\Main\Application;

public function syncAction(): array
{
	Application::getInstance()->addBackgroundJob(
		static function (): void {
			(new CatalogSyncService())->processBatch(50);
		},
		[],
		Application::JOB_PRIORITY_LOW,
	);

	return ['status' => 'accepted'];
}
```

## Example 3

Показывает: ограниченный батч, checkpoint и защита от перекрывающихся запусков.
Почему это good pattern: повторный вход не портит данные, прогресс переживает обрыв, а overlapping run пропускается явно.

```php
use Bitrix\Main\Data\Storage\PersistentStorageInterface;
use Bitrix\Main\Diag\LoggerFactory;
use Psr\Log\LoggerInterface;

final class ReindexAgent
{
	private const LOCK_KEY = 'vendor.example.reindex.lock';
	private const CURSOR_KEY = 'vendor.example.reindex.cursor';
	private const BATCH_SIZE = 200;

	public static function run(?PersistentStorageInterface $storage = null): string
	{
		$storage ??= \Bitrix\Main\DI\ServiceLocator::getInstance()
			->get(PersistentStorageInterface::class);
		$logger = self::logger();

		if ($storage->get(self::LOCK_KEY))
		{
			$logger->warning('Reindex skipped: overlapping run');

			return __METHOD__ . '();';
		}

		$storage->set(self::LOCK_KEY, ['at' => time()], 600);

		try
		{
			$cursor = (int)($storage->get(self::CURSOR_KEY)['id'] ?? 0);
			$nextCursor = (new ReindexService())->processFrom($cursor, self::BATCH_SIZE);

			if ($nextCursor === null)
			{
				$storage->delete(self::CURSOR_KEY);

				return '';
			}

			$storage->set(self::CURSOR_KEY, ['id' => $nextCursor], 86400);

			return __METHOD__ . '();';
		}
		catch (\Throwable $exception)
		{
			$logger->error('Reindex step failed', [
				'cursor' => $cursor ?? null,
				'exception' => $exception->getMessage(),
			]);

			// Сохраняем агент и даём повторить шаг после отсрочки ядра.
			return __METHOD__ . '();';
		}
		finally
		{
			$storage->delete(self::LOCK_KEY);
		}
	}

	private static function logger(): LoggerInterface
	{
		return (new LoggerFactory())->createById('vendor.example.reindex');
	}
}
```

## Example 4

Показывает: поиск и изменение интервала существующего агента через `GetList` / `Update`.

```php
$agent = CAgent::GetList(
	['ID' => 'DESC'],
	[
		'=NAME' => 'Vendor\\Example\\Infrastructure\\Agent\\SyncCatalogAgent::run();',
		'MODULE_ID' => 'vendor.example',
	],
)->Fetch();

if ($agent)
{
	CAgent::Update((int)$agent['ID'], ['AGENT_INTERVAL' => 7200]);
}
```

## Example 5

Показывает: когда агент не нужен — разовая отложенная работа текущего hit через `addBackgroundJob`, а не запись в `b_agent`.

```php
use Bitrix\Main\Application;

Application::getInstance()->addBackgroundJob(
	[MailService::class, 'sendWelcome'],
	[$userId],
	Application::JOB_PRIORITY_NORMAL,
);
```

Если позже понадобятся ретраи и хранение заданий между запросами, переноси сценарий на очередь сообщений или CLI worker, а не размножай одноразовые агенты на каждый hit.

## Common Mistakes

- Вернуть из функции агента `true`/`1` или ничего не вернуть и ожидать, что агент останется в расписании.
- Регистрировать агент на каждом hit без проверки существования.
- Класть многочасовой импорт целиком в один проход на хитах без батча и checkpoint.
- Глотать `\Throwable` без лога и без явного `return` строки вызова.

## Checklist

- Для расписания выбран `CAgent`, а для разовой работы после ответа — `addBackgroundJob` или другой подходящий механизм?
- `AddAgent` указывает module id, интервал и тип (`Y`/`N`) осознанно под режим hits/cron?
- Функция агента возвращает строку вызова (или `Callback`) для продолжения и пустую строку/`null`/`false` для удаления?
- Регистрация и снятие агента согласованы с install/uninstall модуля?
- Работа идемпотентна, батч ограничен, progress сохранён вне «надежды на один долгий hit»?
- Есть защита от overlapping run или явный skip при активной блокировке?
- Ошибки логируются, а необработанный fatal path не считается нормальным способом «удалить» агент?
- Тяжёлая работа не выполняется в синхронной части пользовательского запроса?
