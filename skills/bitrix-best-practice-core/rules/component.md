# Component

## Boundaries

- Этот файл покрывает классовые компоненты на `\CBitrixComponent`: файл `class.php`, lifecycle (`onPrepareComponentParams()`, `executeComponent()`, `listKeysSignedParameters()`), result cache компонента (`startResultCache()`, `abortResultCache()`, `setResultCacheKeys()`), `component_epilog.php` и AJAX-действия через `Bitrix\Main\Engine\Contract\Controllerable`.
- Этот файл помогает выбрать между `class.php` и procedural `component.php`, а также разделить ответственность между `class.php`, `template.php` и `component_epilog.php`.
- Этот файл не описывает общий Engine Controller lifecycle, attributes и filters как самостоятельную тему; для `Bitrix\Main\Engine\Controller` переходи в [controller.md](controller.md).
- Этот файл не заменяет выбор между `Cache`, `ManagedCache` и `TaggedCache` вне component result cache; для общего cache layer переходи в [cache.md](cache.md).
- Этот файл не описывает загрузку модулей как отдельную абстракцию; для `Loader::includeModule()` / `requireModule()` переходи в [loader.md](loader.md).
- Этот файл не описывает HTTP-ответ, cookies и redirect вне component/AJAX-контракта; для response layer переходи в [response.md](response.md).

## Rules

- Для нетривиального компонента предпочитай `class.php` с классом, наследующим `\CBitrixComponent`, а не procedural `component.php`.
- В `onPrepareComponentParams($arParams)` один раз приводи типы, задавай значения по умолчанию и нормализуй параметры до кеширования и выполнения; не повторяй эту нормализацию в `executeComponent()` и шаблоне.
- В `executeComponent()` загружай модули через `Bitrix\Main\Loader`, проверяй доступ, управляй result cache, собирай `$this->arResult` и вызывай `$this->includeComponentTemplate()`; не завершай запрос через `die()` или `exit()`.
- Если компонент отдаёт AJAX-действия, реализуй `Bitrix\Main\Engine\Contract\Controllerable` и объявляй действия через `configureActions()` плюс методы `*Action()`; не создавай отдельный `ajax.php` с `prolog_before.php` и ручным `echo json_encode(...)`.
- В `listKeysSignedParameters()` явно перечисляй только те параметры, которые реально нужны AJAX-действиям; не подписывай весь `$arParams`.
- Для AJAX-действий явно настраивай prefilters (`Authentication`, `HttpMethod`, `Csrf`, проверки доступа); не отключай CSRF и auth без узкой и осознанной причины.
- Ошибки AJAX-действий оформляй через `Errorable` / `ErrorableImplementation` и `addError(new Error(...))`; не собирай собственный JSON-протокол ошибок поверх Engine.
- Вызывай `startResultCache($cacheTime, $additionalCacheId)` с явным `$additionalCacheId`, если вывод зависит от контекста вне `$arParams`: групп пользователя, пагинации, фильтров, сайта, валюты и аналогичных факторов.
- Внутри блока после успешного `startResultCache()` при ошибке, отсутствии записи (в том числе 404) или раннем выходе всегда вызывай `$this->abortResultCache()`.
- Через `$this->setResultCacheKeys([...])` оставляй минимальный набор ключей, которые действительно нужны `component_epilog.php`; не складывай туда весь `$arResult`.
- Title страницы, breadcrumbs, meta и другие side-effect операции выноси в `component_epilog.php` или за пределы кешируемого блока; не фиксируй их внутри result cache.
- Если нужна точечная инвалидация result cache, регистрируй теги через `Application::getInstance()->getTaggedCache()` в связке с component cache path; сами payload и ключи result cache по-прежнему веди через API компонента.
- В `template.php` не выполняй ORM/DB-запросы и прикладную бизнес-логику; в `class.php` не собирай HTML разметку.
- В шаблоне экранируй вывод через `htmlspecialcharsbx()` или эквивалентный безопасный helper; не печатай сырые пользовательские и внешние данные.

## Decision Guide

- Если компонент только выводит готовый `$arResult` без ветвлений, кеша и AJAX, допустим простой procedural `component.php`; как только появляются params normalization, cache, access checks или actions — переходи на `class.php`.
- Если нужен AJAX к тому же компоненту и его параметрам, предпочитай `Controllerable` на классе компонента; отдельный `Bitrix\Main\Engine\Controller` оставляй для самостоятельного API вне component contract.
- Если данные зависят только от `$arParams` и TTL, достаточно `startResultCache($cacheTime)`; если влияет пользовательский или запросный контекст вне params — добавляй `$additionalCacheId`.
- Если операция меняет title, nav chain или meta, она принадлежит `component_epilog.php`, а не кешируемому телу `executeComponent()`.

## Related Rules

- [controller.md](controller.md) — для Engine Controller, filters, `*Action()` и response lifecycle вне component `Controllerable`.
- [cache.md](cache.md) — для `Bitrix\Main\Data\Cache`, `ManagedCache` и `TaggedCache` вне component result cache.
- [loader.md](loader.md) — для выбора между `includeModule()` и `requireModule()`.
- [error.md](error.md) — для контракта `Error` / `ErrorCollection`.
- [response.md](response.md) — для низкоуровневого HTTP-ответа и JSON response helpers.

## Example 1

Показывает: базовый `class.php` с нормализацией параметров, загрузкой модуля, доступом, result cache и подключением шаблона.
Почему это good pattern: params готовятся один раз до cache/execution, а `executeComponent()` остаётся orchestration без `die()`/`exit()`.

```php
<?php

if (!defined('B_PROLOG_INCLUDED') || B_PROLOG_INCLUDED !== true)
{
	die();
}

use Bitrix\Main\Loader;
use Bitrix\Main\Localization\Loc;

class ExampleItemsComponent extends \CBitrixComponent
{
	public function onPrepareComponentParams($arParams)
	{
		$arParams['IBLOCK_ID'] = (int)($arParams['IBLOCK_ID'] ?? 0);
		$arParams['CACHE_TIME'] = isset($arParams['CACHE_TIME'])
			? (int)$arParams['CACHE_TIME']
			: 3600;
		$arParams['PAGE_SIZE'] = max(1, (int)($arParams['PAGE_SIZE'] ?? 20));

		return $arParams;
	}

	public function executeComponent()
	{
		if (!Loader::includeModule('iblock'))
		{
			ShowError(Loc::getMessage('EXAMPLE_MODULE_NOT_INSTALLED'));

			return;
		}

		if ($this->arParams['IBLOCK_ID'] <= 0)
		{
			ShowError(Loc::getMessage('EXAMPLE_WRONG_IBLOCK'));

			return;
		}

		if ($this->startResultCache())
		{
			$this->arResult['ITEMS'] = $this->loadItems();
			$this->setResultCacheKeys([]);
			$this->includeComponentTemplate();
		}
	}

	private function loadItems(): array
	{
		return [];
	}
}
```

## Example 2

Показывает: `$additionalCacheId` и `abortResultCache()` для контекста вне `$arParams` и для 404/error path.
Почему это good pattern: кеш не смешивает выдачу разных пользователей и фильтров, а ошибочный результат не сохраняется.

```php
public function executeComponent()
{
	global $USER;

	$filter = (string)$this->request->get('filter');
	$page = max(1, (int)$this->request->get('PAGEN_1'));
	$additionalCacheId = [
		$USER->GetGroups(),
		$filter,
		$page,
		SITE_ID,
	];

	if ($this->startResultCache($this->arParams['CACHE_TIME'], $additionalCacheId))
	{
		$item = $this->loadItem((int)$this->arParams['ELEMENT_ID']);
		if ($item === null)
		{
			$this->abortResultCache();
			\Bitrix\Iblock\Component\Tools::process404(
				'Element not found',
				true,
				true
			);

			return;
		}

		$this->arResult['ITEM'] = $item;
		$this->setResultCacheKeys([]);
		$this->includeComponentTemplate();
	}
}
```

## Example 3

Показывает: минимальные `setResultCacheKeys()` и side-effect операции в `component_epilog.php`.
Почему это good pattern: в cache остаются только нужные ключи, а title и breadcrumbs не замораживаются внутри result cache.

`class.php`:

```php
if ($this->startResultCache())
{
	$this->arResult['ITEM'] = $this->loadItem((int)$this->arParams['ELEMENT_ID']);
	$this->arResult['NAV_TITLE'] = (string)$this->arResult['ITEM']['NAME'];
	$this->setResultCacheKeys(['NAV_TITLE']);
	$this->includeComponentTemplate();
}
```

`component_epilog.php`:

```php
<?php

if (!defined('B_PROLOG_INCLUDED') || B_PROLOG_INCLUDED !== true)
{
	die();
}

if (!empty($arResult['NAV_TITLE']))
{
	$APPLICATION->SetTitle($arResult['NAV_TITLE']);
	$APPLICATION->AddChainItem($arResult['NAV_TITLE']);
}
```

## Example 4

Показывает: tagged cache вместе с component result cache для точечной инвалидации.
Почему это good pattern: payload остаётся в result cache компонента, а теги дают управляемый сброс при изменении источника.

```php
use Bitrix\Main\Application;

if ($this->startResultCache())
{
	$taggedCache = Application::getInstance()->getTaggedCache();
	$cachePath = $this->getCachePath();

	$taggedCache->startTagCache($cachePath);
	try
	{
		$iblockId = (int)$this->arParams['IBLOCK_ID'];
		$this->arResult['ITEMS'] = $this->loadItems($iblockId);
		$taggedCache->registerTag('iblock_id_' . $iblockId);
		$taggedCache->endTagCache();

		$this->setResultCacheKeys([]);
		$this->includeComponentTemplate();
	}
	catch (\Throwable $exception)
	{
		$taggedCache->abortTagCache();
		$this->abortResultCache();
		throw $exception;
	}
}
```

## Example 5

Показывает: AJAX через `Controllerable` с явными prefilters, signed parameters и `Errorable`.
Почему это good pattern: действия живут в классе компонента, CSRF/auth не отключены «для удобства», а ошибки идут через стандартный Engine-контракт.

```php
<?php

if (!defined('B_PROLOG_INCLUDED') || B_PROLOG_INCLUDED !== true)
{
	die();
}

use Bitrix\Main\Engine\ActionFilter;
use Bitrix\Main\Engine\Contract\Controllerable;
use Bitrix\Main\Error;
use Bitrix\Main\Errorable;
use Bitrix\Main\ErrorableImplementation;
use Bitrix\Main\ErrorCollection;
use Bitrix\Main\Loader;

class ExampleItemsComponent extends \CBitrixComponent implements Controllerable, Errorable
{
	use ErrorableImplementation;

	public function __construct($component = null)
	{
		parent::__construct($component);
		$this->errorCollection = new ErrorCollection();
	}

	public function configureActions()
	{
		return [
			'addToCart' => [
				'prefilters' => [
					new ActionFilter\Authentication(),
					new ActionFilter\HttpMethod([ActionFilter\HttpMethod::METHOD_POST]),
					new ActionFilter\Csrf(),
				],
			],
		];
	}

	protected function listKeysSignedParameters()
	{
		return [
			'IBLOCK_ID',
		];
	}

	public function addToCartAction(int $productId): ?array
	{
		if ($productId <= 0)
		{
			$this->addError(new Error('Invalid product id.'));

			return null;
		}

		if (!Loader::includeModule('catalog'))
		{
			$this->addError(new Error('Catalog module is not installed.'));

			return null;
		}

		return [
			'productId' => $productId,
			'status' => 'added',
		];
	}
}
```

## Example 6

Показывает: тонкий шаблон без запросов к БД и с экранированием вывода.
Почему это good pattern: `class.php` готовит данные, `template.php` только рендерит HTML.

```php
<?php

if (!defined('B_PROLOG_INCLUDED') || B_PROLOG_INCLUDED !== true)
{
	die();
}

/** @var array $arResult */

foreach ($arResult['ITEMS'] as $item)
{
	$title = htmlspecialcharsbx((string)$item['NAME']);
	$url = htmlspecialcharsbx((string)$item['DETAIL_PAGE_URL']);
	?>
	<a href="<?= $url ?>"><?= $title ?></a>
	<?php
}
```

## Legacy / Exceptions

- Procedural `component.php` допустим только для совсем простых обёрток без нормализации params, cache branching, access checks и AJAX.
- Отдельный `ajax.php` не делай новым default; оставляй его только в узком legacy-патче, где миграция на `Controllerable` не входит в задачу.
- `Application::getInstance()->getTaggedCache()` в компоненте — допустимый framework entry point для result cache; это не повод переносить весь service-layer cache flow на `Application` вместо DI, см. [cache.md](cache.md).

## Common Mistakes

- Кешировать результат без `$additionalCacheId`, когда выдача зависит от пользователя, пагинации, фильтра или сайта.
- Забывать `abortResultCache()` на 404 и error path внутри `startResultCache()`.
- Отключать `Csrf` / `Authentication` у component AJAX «чтобы заработало» вместо явной модели доступа.

## Checklist

- Для нетривиального компонента выбран `class.php` на `\CBitrixComponent`, а не procedural `component.php`?
- Параметры нормализуются в `onPrepareComponentParams()`, а не повторно в шаблоне?
- `executeComponent()` завершает работу без `die()` / `exit()` и подключает шаблон через `includeComponentTemplate()`?
- Если вывод зависит от контекста вне `$arParams`, в `startResultCache()` передан явный `$additionalCacheId`?
- На ошибке, 404 и раннем выходе внутри result cache вызывается `abortResultCache()`?
- `setResultCacheKeys()` содержит только ключи, нужные `component_epilog.php`?
- Title, breadcrumbs и meta вынесены из кешируемого блока в `component_epilog.php` или наружу?
- AJAX реализован через `Controllerable` + `*Action()`, а не через отдельный `ajax.php` с ручным JSON?
- `listKeysSignedParameters()` белый список минимален и достаточен для действий?
- У AJAX-действий явно настроены нужные prefilters, а CSRF/auth не отключены без причины?
- Ошибки AJAX оформлены через `Errorable` / `addError()`?
- В `template.php` нет ORM/DB и бизнес-логики, а вывод экранирован?
