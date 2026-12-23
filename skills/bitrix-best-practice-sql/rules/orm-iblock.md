# ORM Iblock

## Boundaries

- Этот файл покрывает чтение элементов и разделов инфоблоков через D7 ORM модуля `iblock`: `Element{ApiCode}Table`, `\Bitrix\Iblock\Iblock::wakeUp()->getEntityDataClass()`, `\Bitrix\Iblock\IblockTable::compileEntity()`, `\Bitrix\Iblock\ElementTable`, `\Bitrix\Iblock\SectionTable` и `\Bitrix\Iblock\Model\Section::compileEntityByIblock()`.
- Этот файл помогает заменить legacy `CIBlockElement::GetList()` / `CIBlockSection::GetList()` на D7 read-path и выбрать правильный ORM-класс под сценарий.
- Этот файл фиксирует write-lifecycle caveat инфоблоков: создание, изменение и удаление элементов/разделов обычно остаются на `CIBlockElement` / `CIBlockSection`, а не на прямых ORM `add()` / `update()` / `delete()` / `save()`.
- Этот файл не переписывает общие правила `query()` / `ConditionTree` / object fetch и не задает общий ORM write-path; для них переходи в `rules/orm-query-filter.md`, `rules/orm-objectify.md` и `rules/orm-persistence-write.md`.

## Rules

- Перед любой работой с инфоблоками проверяй подключение модуля через `Loader::includeModule('iblock')` или `Loader::requireModule('iblock')`.
- Для нового чтения элементов с свойствами предпочитай D7 ORM-класс инфоблока `Element{ApiCode}Table`, а не `CIBlockElement::GetList()`.
- Получай ORM-класс элементов через `\Bitrix\Iblock\Iblock::wakeUp($iblockId)->getEntityDataClass()`, `\Bitrix\Iblock\IblockTable::compileEntity($apiCode)->getDataClass()` или напрямую через сгенерированный `\Bitrix\Iblock\Elements\Element{ApiCode}Table`.
- Для `Element{ApiCode}Table` / `getEntityDataClass()` / `compileEntity()` обязательно заполняй `API_CODE` у инфоблока; без него ORM-класса элементов нет.
- Если свойства не нужны и достаточно базовых полей элемента, используй общий `\Bitrix\Iblock\ElementTable` с явным фильтром по `IBLOCK_ID`.
- Для разделов одного инфоблока с UF и иерархией предпочитай `\Bitrix\Iblock\Model\Section::compileEntityByIblock($iblockId)`; для базовых полей разделов без UF допустим общий `\Bitrix\Iblock\SectionTable`.
- В `select` перечисляй только нужные поля и коды свойств; не используй `['*']` и не тащи в выборку лишние свойства «на всякий случай».
- Одиночное свойство выбирай по символьному коду свойства в `setSelect(['AUTHOR'])` и читай через object API; для array fetch задавай короткий псевдоним вроде `'AUTHOR_VALUE' => 'AUTHOR.VALUE'`.
- Множественное свойство в фильтре, сортировке или join-select размножает строки: используй `setDistinct()`, либо сначала ограничь выборку без множественных свойств, а значения догрузи через `fill()`.
- Для object-first сценария завершай query через `fetchObject()` / `fetchCollection()`; для плоского списка или lightweight payload используй `fetch()` / `fetchAll()`.
- Кешируй ORM-выборку через `setCacheTtl()` и `cacheJoins(true)`, либо через `cache => ['ttl' => ..., 'cache_joins' => true]` в `getList()`; без `cache_joins` запрос со свойствами/связями не кешируется.
- Не оставляй N+1: не вызывай отдельный `GetList` / query на каждый элемент или свойство внутри цикла, если данные можно выбрать одним запросом или догрузить коллекцией через `fill()`.
- ORM-запрос не проверяет права пользователя, период активности и документооборот сам по себе; если нужен `CHECK_PERMISSIONS` или active-period contract, либо добавь явные условия, либо оставь legacy `CIBlockElement::GetList()` / `CIBlockSection::GetList()` как узкий compatibility path.
- Для создания, обновления и удаления элементов/разделов, где важны события классического API, поисковый индекс, фасеты, SEO или обработчики инфоблока, используй `CIBlockElement` / `CIBlockSection` (или другой официальный module API), а не прямую ORM-запись в обход lifecycle.

## Decision Guide

- Если нужно читать элементы одного инфоблока вместе со свойствами, выбирай `Element{ApiCode}Table` / `getEntityDataClass()`.
- Если нужны только базовые поля элемента без свойств, выбирай `\Bitrix\Iblock\ElementTable`.
- Если нужны разделы одного инфоблока с UF / деревом, выбирай `Section::compileEntityByIblock()`.
- Если нужна выборка с проверкой прав пользователя и D7-path этого не закрывает, оставляй `CIBlockElement::GetList()` / `CIBlockSection::GetList()` с явным permission contract.
- Если задача про запись элемента или раздела с полноценным iblock lifecycle, выбирай `CIBlockElement` / `CIBlockSection`, а не ORM `save()`.
- Если задача уже не про инфоблоки, а про общий query/filter или Objectify, возвращайся в `rules/orm-query-filter.md` и `rules/orm-objectify.md`.

## Related Rules

- `rules/orm-query-filter.md` — для `query()`, `ConditionTree`, runtime fields и выбора между object/array fetch.
- `rules/orm-objectify.md` — для `EntityObject`, `Collection`, `fill()` и relation graph после выборки.
- `rules/orm-persistence-write.md` — для общего ORM write-path вне lifecycle инфоблоков.

## Example 1

Показывает: default path чтения элементов инфоблока через D7 ORM по `iblockId`.
Почему это good pattern: модуль подключен явно, ORM-класс получен штатно, в `select` только нужные поля и свойство, результат приходит объектом.

```php
use Bitrix\Iblock\Iblock;
use Bitrix\Main\Loader;

if (!Loader::includeModule('iblock'))
{
	return [];
}

$elementClass = Iblock::wakeUp($iblockId)->getEntityDataClass();
if ($elementClass === null)
{
	throw new \RuntimeException('У инфоблока не задан API_CODE');
}

$element = $elementClass::query()
	->setSelect(['ID', 'NAME', 'ACTIVE', 'AUTHOR'])
	->where('ACTIVE', true)
	->where('ID', $elementId)
	->fetchObject();

if ($element === null)
{
	return null;
}

return [
	'id' => $element->getId(),
	'name' => $element->getName(),
	'author' => $element->get('AUTHOR')?->getValue(),
];
```

## Example 2

Показывает: получение ORM-класса по `API_CODE` и кешируемую выборку списка.
Почему это good pattern: класс компилируется по символьному коду API, а кеш учитывает joins свойств.

```php
use Bitrix\Iblock\IblockTable;
use Bitrix\Main\Loader;

if (!Loader::includeModule('iblock'))
{
	return [];
}

$entity = IblockTable::compileEntity('News');
if ($entity === false)
{
	throw new \RuntimeException('Не удалось скомпилировать ORM-класс элементов');
}

$elementClass = $entity->getDataClass();

return $elementClass::getList([
	'select' => [
		'ID',
		'NAME',
		'AUTHOR_VALUE' => 'AUTHOR.VALUE',
	],
	'filter' => [
		'=ACTIVE' => 'Y',
	],
	'order' => ['ID' => 'DESC'],
	'limit' => 20,
	'cache' => [
		'ttl' => 3600,
		'cache_joins' => true,
	],
])->fetchAll();
```

## Example 3

Показывает: чтение базовых полей без свойств через общий `ElementTable` и разделов через `Section::compileEntityByIblock()`.
Почему это good pattern: свойства не тащатся в запрос без нужды, а разделы берутся ORM-классом конкретного инфоблока.

```php
use Bitrix\Iblock\ElementTable;
use Bitrix\Iblock\Model\Section;
use Bitrix\Main\Loader;

if (!Loader::includeModule('iblock'))
{
	return [];
}

$elements = ElementTable::query()
	->setSelect(['ID', 'NAME', 'IBLOCK_SECTION_ID'])
	->where('IBLOCK_ID', $iblockId)
	->where('ACTIVE', true)
	->setOrder(['SORT' => 'ASC'])
	->fetchAll();

$sectionClass = Section::compileEntityByIblock($iblockId);
if ($sectionClass === null)
{
	throw new \RuntimeException('Не удалось скомпилировать ORM-класс разделов');
}

$sections = $sectionClass::query()
	->setSelect(['ID', 'NAME', 'IBLOCK_SECTION_ID', 'LEFT_MARGIN', 'RIGHT_MARGIN'])
	->where('ACTIVE', true)
	->setOrder(['LEFT_MARGIN' => 'ASC'])
	->fetchAll();

return [
	'elements' => $elements,
	'sections' => $sections,
];
```

## Example 4

Показывает: безопасную работу с множественным свойством при ограниченной выборке.
Почему это good pattern: `limit` считает элементы, а не строки значений, а множественные значения догружаются отдельным `fill()` без N+1 в прикладном цикле.

```php
use Bitrix\Iblock\Iblock;
use Bitrix\Main\Loader;

if (!Loader::includeModule('iblock'))
{
	return [];
}

$elementClass = Iblock::wakeUp($iblockId)->getEntityDataClass();

$collection = $elementClass::query()
	->setSelect(['ID', 'NAME'])
	->where('ACTIVE', true)
	->setOrder(['ID' => 'DESC'])
	->setLimit(50)
	->fetchCollection();

$collection->fill(['KEYWORDS']);

$result = [];
foreach ($collection as $element)
{
	$keywords = [];
	foreach ($element->get('KEYWORDS') as $keyword)
	{
		$keywords[] = $keyword->getValue();
	}

	$result[] = [
		'id' => $element->getId(),
		'name' => $element->getName(),
		'keywords' => $keywords,
	];
}

return $result;
```

## Example 5

Показывает: запись элемента через `CIBlockElement`, а не через ORM `save()`.
Когда уместно: нужно сохранить события, поиск, фасеты и остальной iblock lifecycle.
Почему это good pattern: чтение может жить в D7 ORM, а write-path не обходит официальный API инфоблока.

```php
use Bitrix\Main\Loader;
use CIBlockElement;

if (!Loader::includeModule('iblock'))
{
	return false;
}

$element = new CIBlockElement();
$elementId = $element->Add([
	'IBLOCK_ID' => $iblockId,
	'NAME' => $name,
	'ACTIVE' => 'Y',
	'PROPERTY_VALUES' => [
		'AUTHOR' => $author,
		'KEYWORDS' => $keywords,
	],
]);

if (!$elementId)
{
	throw new \RuntimeException($element->LAST_ERROR);
}

return (int)$elementId;
```

## Legacy / Exceptions

- `CIBlockElement::GetList()` и `CIBlockSection::GetList()` допустимы как compatibility path, когда нужен permission/active-period contract, которого D7-query сам не обеспечивает, либо когда задача — точечный патч legacy-кода без миграции read-path.
- Прямая ORM-запись элемента/раздела допустима только как узкий technical path, если проект явно принимает обход событий, поиска, фасетов и связанных индексов; это не default для прикладного кода.
- Общие `\Bitrix\Iblock\ElementTable` и `\Bitrix\Iblock\SectionTable` допустимы для кросс-инфоблочных или property-free выборок, но не заменяют `Element{ApiCode}Table`, когда нужны свойства.

## Common Mistakes

- Не вызывай `getEntityDataClass()` / `compileEntity()` у инфоблока без `API_CODE` и не маскируй это fallback на `CIBlockElement::GetList()` без явной причины.
- Не пиши элементы через ORM `add()` / `update()` / `delete()` / `save()`, если сценарию нужны события, поиск или фасеты инфоблока.
- Не смешивай формат параметров `CIBlockElement::GetList()` и ORM `getList()` / `query()` как будто это один API.

## Checklist

- Перед выборкой подключен модуль `iblock` через `Loader`?
- Для чтения со свойствами выбран `Element{ApiCode}Table` / `getEntityDataClass()`, а не новый `CIBlockElement::GetList()` по инерции?
- У инфоблока задан `API_CODE`, если используется generated/compiled ORM-класс элементов?
- В `select` только нужные поля и свойства, без лишнего `*`?
- Для множественных свойств учтены дубли строк, `setDistinct()` или отдельный `fill()`?
- Между `fetchObject()` / `fetchCollection()` и `fetch()` / `fetchAll()` выбран осознанный result shape?
- Кеш ORM-запроса со связями включает `cache_joins` / `cacheJoins(true)`?
- Нет N+1 по элементам, разделам или свойствам внутри цикла?
- Создание/изменение/удаление элементов и разделов идет через `CIBlockElement` / `CIBlockSection`, если нужен iblock lifecycle?
- Legacy `GetList` оставлен только как узкий compatibility path, а не как новый default?
