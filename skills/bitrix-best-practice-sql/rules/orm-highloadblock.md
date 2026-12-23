# ORM HighloadBlock

## Boundaries

- Этот файл покрывает работу с Highload-блоками модуля `highloadblock`: подключение модуля, поиск блока, `HighloadBlockTable::compileEntity()`, получение `DataManager` через `getDataClass()` и CRUD по элементам HL.
- Этот файл фиксирует стабильный lookup по `NAME` / `TABLE_NAME`, однократную компиляцию entity, чтение через ORM query/getList и запись через `add()` / `update()` / `delete()` с проверкой `Result`.
- Этот файл покрывает особенности UF-полей HL (`UF_*`), включая multiple-значения и риск размножения строк при фильтрации/join.
- Этот файл не описывает общий query-builder, Objectify lifecycle и batch persistence для обычных `*Table`; для них переходи в `rules/orm-query-filter.md`, `rules/orm-objectify.md` и `rules/orm-persistence-write.md`.
- Этот файл не описывает raw SQL через `Connection`; для него переходи в `rules/query-execution.md`, и не считай raw SQL допустимым default path для HL-таблиц.

## Rules

- Перед любой работой с HL вызывай `Loader::includeModule('highloadblock')` или `Loader::requireModule('highloadblock')` и обрабатывай отсутствие модуля явно.
- Ищи Highload-блок по стабильному `NAME` или `TABLE_NAME`, а не по захардкоженному числовому `ID`: ID расходится между dev, stage и prod.
- Для lookup используй `HighloadBlockTable::getRow()` с явным `filter` и `cache` (`['ttl' => ...]`); не дергай metadata без кеша в горячем path.
- Перед `HighloadBlockTable::compileEntity($hlblock)` всегда проверяй, что `$hlblock` не `null`; отсутствующий блок — это ошибка конфигурации, а не повод продолжать с пустым entity.
- Компилируй entity один раз: `HighloadBlockTable::compileEntity($hlblock)->getDataClass()`, сохрани класс `DataManager` и переиспользуй его.
- Не вызывай повторный lookup в `HighloadBlockTable` и `compileEntity()` внутри циклов, batch-обработчиков или на каждый HTTP-запрос без нужды; при частом использовании вынеси резолв в небольшой repository/resolver.
- Читай элементы через `$entityDataClass::query()` или `getList()` с явным `select`, `filter`, `limit` и `cache`; не используй `select => ['*']` как default.
- Если в выборке есть joins, включай `cache_joins` вместе с `ttl`, иначе кеш ORM может не покрыть join-результат.
- Для нового read-path предпочитай `query()` и явный fluent API; `getList()` допустим как compatibility path в уже существующем HL-коде.
- Пиши элементы только через `$entityDataClass::add()`, `update()` и `delete()`; после каждой операции проверяй `$result->isSuccess()` и читай `$result->getErrorMessages()`.
- Не пиши и не читай HL-таблицы сырым SQL в обход ORM: это обходит UF-валидацию, события HL вроде `OnBeforeAdd` / `OnAfterAdd` и служебные таблицы multiple-UF.
- Multiple UF (`UF_*` с множественным значением) передавай массивом через ORM на запись; не сериализуй значения вручную в строку или JSON.
- При фильтре или join по нескольким multiple-UF учитывай риск дублирования строк и осознанно применяй `disableDataDoubling()` или перестройку запроса, а не «уникализацию» уже после fetch.

## Decision Guide

- Если модуль обязателен для сценария и без него продолжать нельзя, выбирай `Loader::requireModule('highloadblock')`.
- Если HL — опциональная интеграция с явной веткой fallback, выбирай `Loader::includeModule('highloadblock')` и обрабатывай `false`.
- Если нужен стабильный идентификатор блока между окружениями, выбирай `NAME` или `TABLE_NAME`, а не `ID`.
- Если `DataManager` нужен в нескольких местах одного сценария, резолви класс один раз и передавай/кешируй его, а не компилируй entity заново.
- Если задача уже не про HL-специфику, а про общий query/filter, Objectify или batch write, возвращайся в соседние ORM rules.

## Related Rules

- `rules/orm-query-filter.md` — для `query()`, `ConditionTree`, `disableDataDoubling()` и выбора result shape.
- `rules/orm-persistence-write.md` — для общего write-path `add()` / `update()` / `delete()` и batch persistence вне HL-контекста.
- `rules/orm-objectify.md` — если дальше работаешь с `EntityObject` / `Collection` после HL-выборки.
- `rules/query-execution.md` — для raw SQL, который не должен становиться обходом HL ORM.

## Example 1

Показывает: обязательное подключение модуля, lookup по `NAME` с кешем и однократную компиляцию `DataManager`.
Почему это good pattern: блок находится по стабильному имени, отсутствие конфигурации ловится до `compileEntity()`, а класс сущности переиспользуется.

```php
use Bitrix\Highloadblock\HighloadBlockTable;
use Bitrix\Main\Loader;
use Bitrix\Main\SystemException;

Loader::requireModule('highloadblock');

$hlblock = HighloadBlockTable::getRow([
	'filter' => [
		'=NAME' => 'ProductDictionary',
	],
	'cache' => [
		'ttl' => 86400,
	],
]);

if ($hlblock === null)
{
	throw new SystemException('Highload-block ProductDictionary is not configured.');
}

$entityDataClass = HighloadBlockTable::compileEntity($hlblock)->getDataClass();
```

## Example 2

Показывает: чтение элементов HL через ORM с явным `select`, `filter`, `limit` и `cache`.
Почему это good pattern: выборка остается в HL ORM lifecycle и не скатывается к raw SQL по физической таблице блока.

```php
$rows = $entityDataClass::query()
	->setSelect(['ID', 'UF_XML_ID', 'UF_NAME', 'UF_ACTIVE'])
	->where('UF_ACTIVE', 'Y')
	->setOrder(['ID' => 'ASC'])
	->setLimit(100)
	->setCacheTtl(3600)
	->fetchAll()
;
```

## Example 3

Показывает: запись через ORM с проверкой `Result` и передачей multiple UF массивом.
Почему это good pattern: UF-валидация, события HL и auxiliary-таблицы multiple-полей остаются внутри ORM, а ошибки не проглатываются.

```php
$addResult = $entityDataClass::add([
	'UF_XML_ID' => $xmlId,
	'UF_NAME' => $name,
	'UF_TAGS' => $tagIds,
]);

if (!$addResult->isSuccess())
{
	return $addResult->getErrorMessages();
}

$elementId = (int)$addResult->getId();

$updateResult = $entityDataClass::update($elementId, [
	'UF_NAME' => $newName,
	'UF_TAGS' => $newTagIds,
]);

if (!$updateResult->isSuccess())
{
	return $updateResult->getErrorMessages();
}

$deleteResult = $entityDataClass::delete($elementId);

if (!$deleteResult->isSuccess())
{
	return $deleteResult->getErrorMessages();
}
```

## Example 4

Показывает: resolver, который компилирует entity один раз и отдает готовый `DataManager` класс для повторного использования.
Почему это good pattern: lookup и `compileEntity()` не размножаются по сервисам и циклам.

```php
use Bitrix\Highloadblock\HighloadBlockTable;
use Bitrix\Main\Loader;
use Bitrix\Main\SystemException;

final class HighloadBlockDataClassResolver
{
	/** @var array<string, class-string> */
	private static array $dataClasses = [];

	public static function resolveByName(string $name): string
	{
		if (isset(self::$dataClasses[$name]))
		{
			return self::$dataClasses[$name];
		}

		Loader::requireModule('highloadblock');

		$hlblock = HighloadBlockTable::getRow([
			'filter' => [
				'=NAME' => $name,
			],
			'cache' => [
				'ttl' => 86400,
			],
		]);

		if ($hlblock === null)
		{
			throw new SystemException(sprintf('Highload-block %s is not configured.', $name));
		}

		self::$dataClasses[$name] = HighloadBlockTable::compileEntity($hlblock)->getDataClass();

		return self::$dataClasses[$name];
	}
}
```

## Example 5

Показывает: compatibility path через `getList()` с `cache` и `cache_joins` при join-выборке.
Когда уместно: surrounding HL-код уже живет на `getList()`, а полная миграция на fluent `query()` не входит в задачу.
Почему это допустимо: чтение остается ORM-native, а joins не выпадают из кеша.

```php
$result = $entityDataClass::getList([
	'select' => [
		'ID',
		'UF_NAME',
		'UF_SECTION_ID',
	],
	'filter' => [
		'=UF_ACTIVE' => 'Y',
	],
	'limit' => 50,
	'cache' => [
		'ttl' => 3600,
		'cache_joins' => true,
	],
]);
```

## Common Mistakes

- Не хардкодь числовой `ID` Highload-блока между окружениями.
- Не вызывай `compileEntity()` на результате lookup без проверки на `null`.
- Не обходи HL ORM сырым SQL по таблице блока и multiple-UF auxiliary tables.

## Checklist

- Модуль `highloadblock` подключен через `Loader::includeModule()` или `Loader::requireModule()` до работы с API?
- Блок ищется по `NAME` или `TABLE_NAME`, а не по захардкоженному `ID`?
- Перед `compileEntity()` есть проверка, что `$hlblock !== null`?
- `DataManager` скомпилирован один раз и переиспользуется, а не собирается заново в цикле?
- Чтение идет через `query()` / `getList()` с явным `select`, а не через `['*']` и не через raw SQL?
- Для кешируемой выборки задан `ttl`, а при joins еще и `cache_joins`?
- Запись идет через `add()` / `update()` / `delete()` с проверкой `isSuccess()` и разбором `getErrorMessages()`?
- Multiple UF передаются массивом через ORM, без ручной сериализации?
- При фильтре/join по нескольким multiple-UF учтен риск дублирования строк?
