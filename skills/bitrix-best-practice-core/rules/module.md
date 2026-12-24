# Module

## Boundaries

- Этот файл покрывает структуру модуля Bitrix (`install/`, `lib/`, `lang/`, `include.php`, `options.php`, `default_option.php`, `.settings.php`), lifecycle установки и удаления, автозагрузку классов модуля и чтение конфигурации через `Bitrix\Main\Config\Configuration`.
- Этот файл помогает отличить `.settings.php` модуля от site-level `/bitrix/.settings.php` / `/local/.settings.php` и `.settings_extra.php`, а также выбрать, куда класть deploy-time config, admin options и registration-секции.
- Этот файл не описывает выбор `Loader::includeModule()` vs `requireModule()`; для этого переходи в [loader.md](loader.md).
- Этот файл не описывает DI-выбор между autowiring, `ServiceLocator::get()` и `new`; для секции `services` и контейнера переходи в [service-locator.md](service-locator.md).
- Этот файл не описывает `Option`, `default_option.php` и admin-форму как самостоятельную тему хранения настроек; для этого переходи в [option.md](option.md).
- Этот файл не описывает контракт `Event` / `registerEventHandler()`; для подписок переходи в [event.md](event.md).
- Этот файл не описывает filters, `*Action()` и AJAX-диспетчер контроллеров; для них переходи в [controller.md](controller.md).

## Rules

- Размещай прикладной модуль в `/local/modules/<moduleId>/`. Идентификатор — только латиница, цифры и точка в нижнем регистре; без ведущей цифры и без `_` в id, чтобы класс установщика (`точка` → `_`) не конфликтовал с другим id.
- Держи каркас модуля предсказуемым: `install/index.php` + `install/version.php`, `lib/` для D7-классов, `lang/<lang>/...` для сообщений, `.settings.php` для registration-секций, при необходимости `include.php`, `options.php` и `default_option.php`.
- В `install/index.php` наследуй установщик от `CModule`, задавай `MODULE_ID`, читай версию из `install/version.php` (`$arModuleVersion['VERSION']` / `VERSION_DATE`) и выноси `MODULE_NAME` / `MODULE_DESCRIPTION` в языковой файл `lang/<lang>/install/index.php`.
- В `DoInstall()` / `DoUninstall()` проверяй права администратора; при отказе вызывай `$APPLICATION->ThrowException(...)` и возвращай именно `false`. Любой другой результат страница Установленные решения считает успехом.
- Разделяй lifecycle: `InstallDB` / `UnInstallDB` для схемы, постоянных handler/agent/UF и данных; `InstallFiles` / `UnInstallFiles` для копирования файлов из `install/` в рабочие каталоги; при необходимости выноси регистрацию событий в отдельный `InstallEvents` / `UnInstallEvents`, вызываемый из `DoInstall` / `DoUninstall`.
- Вызывай `ModuleManager::registerModule()` до кода, которому нужен `Loader::includeModule()` и классы из `lib/`. Если `InstallDB()` только гоняет SQL и не грузит модуль, регистрацию допустимо оставить после успешного SQL, как в [архитектуре модулей](https://docs.1c-bitrix.ru/pages/modules/architecture.html).
- В `UnInstallDB()` снимай то, что поставил модуль: `unRegisterEventHandler()`, UF и прочие постоянные зависимости. Не рассчитывай, что `ModuleManager::unRegisterModule()` удалит обработчики событий: он снимает агентов модуля и права групп, но не event subscriptions.
- При ошибке установки не оставляй полуустановленное состояние: не вызывай `registerModule()`, верни `false` из `DoInstall()` до `IncludeAdminFile()`. Возврат `false` из `InstallDB()` / `InstallFiles()` сам по себе установку не останавливает, если `DoInstall()` это не проверяет.
- Классы модуля клади в `lib/` по соглашению пространства имён: `vendor.module` → `Vendor\Module\...`, путь после `lib/` повторяет остаток FQCN. Для такого кода отдельная карта автозагрузки не нужна: её регистрирует `Loader::includeModule()`.
- Используй `Loader::registerAutoLoadClasses()` только для классов вне соглашения `lib/` / PSR-4 (legacy `classes/`, нестандартные пути). Дополнительный namespace вне соглашения модуля регистрируй через `Loader::registerNamespace()`.
- Не подменяй module autoload site-level секцией `composer` без необходимости: `composer.config_path` в `/bitrix|.settings.php` / `/local/.settings.php` относится к автозагрузчику проекта, а не к каркасу одного модуля.
- Держи `include.php` тонким: только явная регистрация autoload/namespace и минимальный bootstrap. Не выполняй в нём установку, запись в БД, сетевые вызовы, тяжёлые запросы и постоянную регистрацию событий — файл подключается на каждый успешный `includeModule()`.
- Не клади секреты, пароли, ключи шифрования и окруженческие credentials в `.settings.php` модуля и не коммить их в site-level `/bitrix|.settings.php`. Секреты и отличия окружений держи в `.settings_extra.php` или вне репозитория; module `.settings.php` оставляй для декларативной registration-конфигурации.
- В `.settings.php` модуля описывай секции в формате `['value' => ..., 'readonly' => true|false]`. Типичные секции модуля: `services`, `controllers`, `console`, `messenger`, а также интеграционные вроде `ui.entity-selector`. Файл модуля ядро не перезаписывает через `Configuration::saveConfiguration()`.
- Помечай registration-секции модуля как `readonly => true`, если их не должны менять runtime API `Configuration`. Отсутствие `readonly` означает, что секция считается незащищённой.
- Читай конфигурацию модуля через `Configuration::getInstance($moduleId)->get($section)` или статический `Configuration::getValue()` только для site-level конфига без module id. Помни: объект модуля пуст, если модуль не установлен или файла нет; site-level `.settings.php` и `.settings_extra.php` к module-файлу не подмешиваются.
- Не путай слои конфигурации: site-level `/local/.settings.php` (приоритет над `/bitrix/.settings.php`, без merge между ними) + `.settings_extra.php` (секция целиком заменяет одноимённую) — для ядра, connections, cache, secrets; module `.settings.php` — для registration модуля; `Option` / `options.php` / `default_option.php` — для админских постоянных настроек в БД.
- Регистрируй shared services модуля в секции `services` и получай их по правилам [service-locator.md](service-locator.md). Сервисы модуля попадают в контейнер при `Loader::includeModule()` через `ServiceLocator::registerByModuleSettings()`; одноимённая запись в site-level `services` может переопределить сервис модуля.
- Для AJAX Engine Controller задавай `controllers.value.defaultNamespace` в `.settings.php` модуля. Без этой секции `BX.ajax.runAction('vendor:module...')` не найдёт контроллер по соглашению диспетчера.
- После установки или удаления не полагайся на «тёплый» процесс без сброса производных кешей маршрутов, меню, managed cache и opcache, если стенд их агрессивно кеширует. Саму регистрацию модуля и `include.php` не дублируй как способ «починить» отсутствующий `registerModule()`.

## Decision Guide

- Если нужен переносимый пакет с установкой/удалением, классами, контроллерами и registration-config — оформляй модуль в `/local/modules/`.
- Если значение — admin/product setting без TTL — `Option` и при необходимости `options.php` / `default_option.php`, см. [option.md](option.md).
- Если значение — deploy-time / secret / connections / cache ядра — site-level `.settings.php` / `.settings_extra.php`, не module options и не module `.settings.php` с секретами.
- Если нужна только загрузка уже установленного модуля в сценарии — [loader.md](loader.md).
- Если вопрос только в получении сервиса из контейнера — [service-locator.md](service-locator.md).

## Related Rules

- [loader.md](loader.md) — `includeModule` / `requireModule` и optional vs mandatory dependency.
- [option.md](option.md) — постоянные настройки в БД vs file-based `Configuration`.
- [service-locator.md](service-locator.md) — секция `services`, FQCN binding и `ServiceLocator`.
- [event.md](event.md) — `registerEventHandler` / `unRegisterEventHandler` в install lifecycle.
- [controller.md](controller.md) — Engine Controller и filters после регистрации `controllers`.
- [routing.md](routing.md) — маршруты в `install/routes/` и их подключение при установке.
- [logger.md](logger.md) — секция `loggers` в `.settings.php`.
- [cache.md](cache.md) — cache API, если после install нужно осознанно инвалидировать derived cache.

## Example 1

Показывает: каркас установщика с проверкой прав, версией, разделением DB/files и безопасным fail path.
Почему это good pattern: модуль либо регистрируется после успешной подготовки, либо установка явно возвращает `false`.

```php
<?php

use Bitrix\Main\Application;
use Bitrix\Main\IO\Directory;
use Bitrix\Main\Localization\Loc;
use Bitrix\Main\ModuleManager;

Loc::loadMessages(__FILE__);

class vendor_example extends CModule
{
	public $MODULE_ID = 'vendor.example';
	public $MODULE_VERSION;
	public $MODULE_VERSION_DATE;
	public $MODULE_NAME;
	public $MODULE_DESCRIPTION;
	public $PARTNER_NAME = 'Vendor';
	public $PARTNER_URI = 'https://example.com';

	public function __construct()
	{
		$arModuleVersion = [];
		include __DIR__ . '/version.php';

		if (isset($arModuleVersion['VERSION'], $arModuleVersion['VERSION_DATE']))
		{
			$this->MODULE_VERSION = $arModuleVersion['VERSION'];
			$this->MODULE_VERSION_DATE = $arModuleVersion['VERSION_DATE'];
		}

		$this->MODULE_NAME = Loc::getMessage('VENDOR_EXAMPLE_MODULE_NAME');
		$this->MODULE_DESCRIPTION = Loc::getMessage('VENDOR_EXAMPLE_MODULE_DESCRIPTION');
	}

	public function DoInstall()
	{
		global $USER, $APPLICATION;

		if (!$USER->IsAdmin())
		{
			$APPLICATION->ThrowException(Loc::getMessage('VENDOR_EXAMPLE_ACCESS_DENIED'));

			return false;
		}

		if (!$this->InstallDB())
		{
			return false;
		}

		$this->InstallFiles();
		ModuleManager::registerModule($this->MODULE_ID);

		return true;
	}

	public function DoUninstall()
	{
		global $USER, $APPLICATION;

		if (!$USER->IsAdmin())
		{
			$APPLICATION->ThrowException(Loc::getMessage('VENDOR_EXAMPLE_ACCESS_DENIED'));

			return false;
		}

		$this->UnInstallFiles();
		$this->UnInstallDB();
		ModuleManager::unRegisterModule($this->MODULE_ID);

		return true;
	}

	public function InstallDB(): bool
	{
		// схема, UF, registerEventHandler — см. rules/event.md
		return true;
	}

	public function UnInstallDB(): bool
	{
		// парный unRegisterEventHandler и откат схемы
		return true;
	}

	public function InstallFiles(): bool
	{
		CopyDirFiles(
			__DIR__ . '/components',
			Application::getDocumentRoot() . '/local/components',
			true,
			true
		);

		return true;
	}

	public function UnInstallFiles(): bool
	{
		Directory::deleteDirectory(
			Application::getDocumentRoot() . '/local/components/vendor/example.widget'
		);

		return true;
	}
}
```

## Example 2

Показывает: `.settings.php` модуля с `services`, `controllers` и интеграционной секцией без секретов.
Почему это good pattern: registration declarative и `readonly`, а DI-детали остаются согласованными с [service-locator.md](service-locator.md).

```php
<?php

use Vendor\Example\Integration\UI\EntitySelector\ItemProvider;
use Vendor\Example\Service\SyncService;
use Vendor\Example\Service\SyncServiceInterface;

return [
	'services' => [
		'value' => [
			SyncServiceInterface::class => [
				'className' => SyncService::class,
			],
		],
		'readonly' => true,
	],
	'controllers' => [
		'value' => [
			'defaultNamespace' => '\\Vendor\\Example\\Infrastructure\\Controller\\Ajax',
		],
		'readonly' => true,
	],
	'ui.entity-selector' => [
		'value' => [
			'entities' => [
				[
					'entityId' => 'vendor-example-item',
					'provider' => [
						'moduleId' => 'vendor.example',
						'className' => ItemProvider::class,
					],
				],
			],
		],
		'readonly' => true,
	],
];
```

## Example 3

Показывает: тонкий `include.php` только с явной картой классов вне `lib/`-соглашения.
Почему это good pattern: нет side effects на каждый `includeModule()`, а PSR-4 для `lib/` остаётся на Loader.

```php
<?php

use Bitrix\Main\Loader;

Loader::registerAutoLoadClasses('vendor.example', [
	'Vendor\\Example\\Legacy\\Tools' => 'classes/tools.php',
]);
```

## Example 4

Показывает: чтение module config через `Configuration::getInstance($moduleId)` и границу с site-level конфигом.
Почему это good pattern: код не путает module registration file с `/bitrix|.settings.php` и не ждёт merge с `.settings_extra.php`.

```php
<?php

use Bitrix\Main\Config\Configuration;
use Bitrix\Main\Loader;

final class ExampleModuleConfig
{
	public function getDefaultControllerNamespace(): ?string
	{
		Loader::requireModule('vendor.example');

		$controllers = Configuration::getInstance('vendor.example')->get('controllers');
		if (!is_array($controllers))
		{
			return null;
		}

		return $controllers['defaultNamespace'] ?? null;
	}

	public function getSiteCacheType(): mixed
	{
		// site-level config: /local|.settings.php или /bitrix|.settings.php (+ .settings_extra.php)
		return Configuration::getValue('cache');
	}
}
```

## Legacy / Exceptions

- Установщик по-прежнему строится на `CModule` и `$APPLICATION->IncludeAdminFile()`: прямого D7-заменителя контракта установки нет.
- В маленьком патче legacy-модуля допустимо сохранить существующий порядок `InstallFiles` / `InstallDB` / `registerModule`, если задача не про миграцию lifecycle. Для нового модуля предпочитай явный fail path и регистрацию до кода, которому нужен `includeModule()`.
- `options.php` нужен только если модулю нужна страница в «Настройки модулей»; сами значения всё равно веди через `Option`, см. [option.md](option.md).

## Common Mistakes

- Не выполнять установку, запись в БД или постоянную подписку на события внутри `include.php`.
- Не коммитить секреты и окруженческие credentials в module или site `.settings.php`.
- Не считать `unRegisterModule()` полной очисткой: event handlers снимай явно.

## Checklist

- Модуль лежит в `/local/modules/<moduleId>/` с корректным id и классом установщика `CModule`?
- `DoInstall` / `DoUninstall` проверяют админа и при отказе возвращают `false`?
- Ошибка установки останавливает `registerModule()`, а uninstall снимает files/DB/handlers до или вместе с `unRegisterModule()`?
- Классы нового кода лежат в `lib/` по namespace-соглашению, а `registerAutoLoadClasses` оставлен для исключений?
- `include.php` без тяжёлых side effects и без install-логики?
- Module `.settings.php` содержит только registration-секции с `value` / `readonly` и без секретов?
- `services` / `controllers` / интеграционные секции не дублируют правила из [service-locator.md](service-locator.md) и [controller.md](controller.md), а только объявляют registration?
- Постоянные admin-настройки не утащены в `.settings.php` вместо `Option`?
- Site-level secrets и env-specific секции уведены в `.settings_extra.php` или вне VCS, а не в module file?
