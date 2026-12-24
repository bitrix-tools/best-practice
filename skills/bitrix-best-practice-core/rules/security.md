# Security

## Boundaries

- Этот файл покрывает прикладные security-решения в Bitrix-коде: CSRF вне готовых controller filters, XSS и экранирование вывода, проверки прав и IDOR, безопасную загрузку файлов, open redirect, хранение секретов и небезопасную десериализацию.
- Этот файл помогает агенту выбрать штатные Bitrix API и не изобретать локальную «защиту» там, где уже есть framework-native путь.
- Этот файл не дублирует wiring CSRF/`Authentication`/`HttpMethod` filters в Engine Controller; для lifecycle filters и attributes переходи в [controller.md](controller.md) и [routing.md](routing.md).
- Этот файл не описывает сборку raw SQL и экранирование через `SqlHelper` / `SqlExpression`; для SQL injection переходи в skill `bitrix-best-practice-sql`, правило `query-execution.md`.
- Этот файл не переписывает SSRF-правила `HttpClient`; для outbound HTTP и `setPrivateIp(false)` переходи в [http-client.md](http-client.md).
- Этот файл не описывает чтение request, validation attributes, JWT codec и cookie API целиком; для них переходи в [request.md](request.md), [validation.md](validation.md), [jwt.md](jwt.md) и [response.md](response.md).

## Rules

- Для Engine Controller оставляй CSRF на штатных prefilters (`ActionFilter\Csrf` / attributes); не дублируй `check_bitrix_sessid()` внутри `*Action()`, если filter уже включен.
- Отключай `Csrf` только для осознанного boundary вроде внешнего webhook с собственной подписью; сразу заменяй его другим доверенным проверкам, а не оставляй state-changing endpoint без защиты.
- Вне Engine Controller — в Closure routing, `PublicPageController`, legacy PHP и собственных AJAX — перед изменением состояния проверяй токен через `check_bitrix_sessid()`; в HTML-форме выводи поле через `bitrix_sessid_post()`, в JS передавай `BX.bitrix_sessid()` параметром `sessid` или заголовком `X-Bitrix-Csrf-Token`.
- Предпочитай POST для state-changing запросов; `bitrix_sessid_get()` допустим только когда GET неизбежен, а после обработки пользователь уходит на URL без токена в query.
- Экранируй недоверенные данные перед выводом в HTML через `htmlspecialcharsbx()` или `\Bitrix\Main\Text\HtmlFilter::encode()`; не выводи сырой пользовательский ввод в шаблон, атрибут или textarea.
- Заключай HTML-атрибуты в двойные кавычки при default `ENT_COMPAT`; если атрибут в одинарных кавычках, передавай `ENT_QUOTES`. Не используй `htmlspecialcharsEx()` как preferred path для нового кода.
- Для строк внутри JavaScript-литералов используй `CUtil::JSEscape()` и держи значение в кавычках; для JSON в `<script>` используй `Bitrix\Main\Web\Json::encode()` по [json.md](json.md).
- Если нужно вывести пользовательский HTML, очищай его через `CBXSanitizer` / `sanitizeHtml()` по whitelist тегов; не подменяй санитайзер «частичным» экранированием.
- Не считай filter `Authentication` проверкой прав на объект: после входа отдельно проверяй операцию или право на конкретную сущность, иначе получишь IDOR через подмену ID.
- В controller/service предпочитай `CurrentUser` / `$this->getCurrentUser()` и `canDoOperation()`; для права на модуль используй `$APPLICATION->GetGroupRight()`, для объекта инфоблока — выборку с `CHECK_PERMISSIONS` и при необходимости `CIBlockElementRights::UserHasRightTo()`.
- Не хардкодь секреты, токены и credential-строки в PHP, шаблонах и публичных JS; храни deploy-time secrets в `Configuration` / `.settings.php`, а не в `Option` и не в репозитории. Детали выбора storage — в [option.md](option.md).
- Не передавай `skip_security_check = true` / `$skipSecurity = true` в `LocalRedirect()` или `Bitrix\Main\Engine\Response\Redirect`, если URL целиком или частично приходит из запроса пользователя; флаг допустим только для заранее известного trusted URL из кода или конфигурации.
- Перед сохранением upload проверяй CSRF и права, затем валидируй файл: наличие upload (`is_uploaded_file`, `UPLOAD_ERR_OK`, непустое `name`), `CFile::CheckFile()` с явным списком расширений и лимитом размера; для изображений дополнительно `CFile::CheckImageFile()` и сравнивай успех с `=== null`.
- Не доверяй MIME из поля `type` браузера как единственной проверке; ограничивай расширения через `CheckFile` / `CheckImageFile`. `CFile::MakeFileArray()` для URL вызывай только после whitelist схемы `http`/`https` и host; метод также принимает локальные пути и file ID.
- Не вызывай `unserialize()` на недоверенной строке без `CheckSerializedData()`; при разборе передавай `['allowed_classes' => false]`. Для нового контракта предпочитай JSON вместо PHP serialize.

## Decision Guide

- Если endpoint — Engine Controller, сначала настрой filters по [controller.md](controller.md); security.md нужен для прав на объект, XSS в render, upload и redirect.
- Если handler — Closure / legacy page, CSRF проверяй `check_bitrix_sessid()` сам.
- Если спор про SQL или ORM filter injection, уходи в SQL skill, а не расширяй этот файл.
- Если спор про outbound URL и private IP, уходи в [http-client.md](http-client.md).
- Если нужно только вернуть redirect response object, смотри [response.md](response.md); вопрос «можно ли skip security на user URL» остается здесь.

## Related Rules

- [controller.md](controller.md) — filters, `Authentication`, CSRF prefilter, `CurrentUser` в action.
- [routing.md](routing.md) — Closure / `PublicPageController` без engine filters.
- [request.md](request.md) — чтение входа без superglobals.
- [validation.md](validation.md) — формат и структура input contract.
- [response.md](response.md) — `Redirect`, cookies, response types.
- [http-client.md](http-client.md) — SSRF и `setPrivateIp(false)`.
- [json.md](json.md) — JSON encoding и экранирование JSON в HTML-атрибуте.
- [option.md](option.md) — `Option` vs `.settings.php` / `Configuration` для secrets.
- `bitrix-best-practice-sql` / `query-execution.md` — raw SQL и `SqlHelper`.

## Example 1

Показывает: CSRF вне Engine Controller — Closure routing сам проверяет `check_bitrix_sessid()` до изменения состояния.
Почему это good pattern: у Closure нет default `Csrf` prefilter, поэтому токен проверяется явно.

```php
use Bitrix\Main\Routing\RoutingConfigurator;

return static function (RoutingConfigurator $routes) {
	$routes->post('/documents/archive/', static function () {
		if (!check_bitrix_sessid())
		{
			return ['status' => 'error'];
		}

		// Дальше — проверка прав на объект и изменение данных.

		return ['status' => 'ok'];
	});
};
```

## Example 2

Показывает: XSS-safe вывод в HTML и безопасную вставку строки в JS-литерал.
Почему это good pattern: HTML и JS экранируются разными API под свой контекст.

```php
use Bitrix\Main\Text\HtmlFilter;

/** @var string $title */
/** @var string $jsMessage */
?>
<h1><?= HtmlFilter::encode($title) ?></h1>
<input type="text" name="title" value="<?= htmlspecialcharsbx($title) ?>" />
<script>
	var message = '<?= CUtil::JSEscape($jsMessage) ?>';
</script>
```

## Example 3

Показывает: после `Authentication` отдельно проверяется право на операцию и объект, а не только факт входа.
Почему это good pattern: filter не заменяет object-level authorization и закрывает IDOR.

```php
use Bitrix\Main\Engine\ActionFilter\Attribute\Rule\Authentication;
use Bitrix\Main\Engine\ActionFilter\Attribute\Rule\HttpMethod;
use Bitrix\Main\Engine\Controller;
use Bitrix\Main\Engine\CurrentUser;
use Bitrix\Main\Error;
use Bitrix\Main\Loader;

final class DocumentController extends Controller
{
	#[Authentication]
	#[HttpMethod([HttpMethod::METHOD_POST])]
	public function renameAction(CurrentUser $user, int $documentId, string $title): ?array
	{
		if (!$user->canDoOperation('vendor_example_edit'))
		{
			$this->addError(new Error('Access denied.'));

			return null;
		}

		if (!Loader::includeModule('iblock'))
		{
			$this->addError(new Error('Module iblock is required.'));

			return null;
		}

		$iblockId = 10;
		$row = \CIBlockElement::GetList(
			[],
			[
				'IBLOCK_ID' => $iblockId,
				'ID' => $documentId,
				'CHECK_PERMISSIONS' => 'Y',
				'MIN_PERMISSION' => 'R',
			],
			false,
			false,
			['ID']
		)->Fetch();

		if (!$row || !\CIBlockElementRights::UserHasRightTo($iblockId, $documentId, 'element_edit'))
		{
			$this->addError(new Error('Document is not available.'));

			return null;
		}

		return ['id' => $documentId, 'title' => $title];
	}
}
```

## Example 4

Показывает: upload с CSRF, проверкой upload-массива, `CFile::CheckFile()` и сохранением через `CFile::SaveFile()`.
Почему это good pattern: расширение и размер ограничены на сервере до записи в `/upload`.

```php
if (!check_bitrix_sessid())
{
	return;
}

$file = $_FILES['document'] ?? null;
if (
	!is_array($file)
	|| !isset($file['name'], $file['tmp_name'], $file['size'], $file['error'])
	|| !is_string($file['name'])
	|| $file['name'] === ''
	|| !is_string($file['tmp_name'])
	|| !is_int($file['size'])
	|| $file['error'] !== UPLOAD_ERR_OK
	|| !is_uploaded_file($file['tmp_name'])
)
{
	return;
}

$error = CFile::CheckFile($file, 5 * 1024 * 1024, false, 'pdf');
if ($error !== '')
{
	return;
}

$fileId = CFile::SaveFile($file, 'vendor.example');
if ($fileId === false)
{
	return;
}
```

## Example 5

Показывает: open redirect — user-controlled URL не получает `skipSecurity`, а trusted external URL из кода может.
Почему это good pattern: флаг пропуска phishing-check не открывает redirect на произвольный host из запроса.

```php
use Bitrix\Main\Engine\Controller;
use Bitrix\Main\Engine\Response\Redirect;
use Bitrix\Main\Web\Uri;

final class ReturnUrlController extends Controller
{
	public function backAction(string $returnUrl): Redirect
	{
		$uri = new Uri($returnUrl);
		$path = $uri->getPath();

		if ($uri->getHost() !== '' || $path === '' || $uri->isPathTraversal())
		{
			return new Redirect('/personal/');
		}

		return new Redirect($path);
	}

	public function partnerCatalogAction(): Redirect
	{
		return new Redirect('https://partner.example/catalog/', true);
	}
}
```

## Example 6

Показывает: безопасный разбор PHP-serialized строки и предпочтение JSON для нового контракта.
Почему это good pattern: `CheckSerializedData` отсекает опасную структуру, а `allowed_classes => false` запрещает восстановление объектов.

```php
use Bitrix\Main\Web\Json;

function decodeLegacyPayload(string $raw): array
{
	if (!CheckSerializedData($raw))
	{
		return [];
	}

	$data = unserialize($raw, ['allowed_classes' => false]);

	return is_array($data) ? $data : [];
}

function decodeNewPayload(string $raw): array
{
	$data = Json::decode($raw);

	return is_array($data) ? $data : [];
}
```

## Common Mistakes

- Считать `Authentication` или CSRF заменой проверки прав на конкретный объект.
- Отключать `Csrf` «для удобства AJAX» без другого trust boundary.
- Вызывать `CFile::MakeFileArray($userUrl)` без whitelist host/scheme.
- Передавать `skipSecurity` / `skip_security_check` для redirect URL из query/post.

## Checklist

- State-changing endpoint защищен CSRF: controller filter или явный `check_bitrix_sessid()` вне controller?
- Недоверенные данные в HTML/атрибутах/JS экранированы API своего контекста, а пользовательский HTML пропущен через санитайзер?
- После авторизации есть object-level / operation check, а не только факт входа?
- Секреты не захардкожены и не лежат в `Option` как credential store?
- User-controlled redirect URL не проходит с `skipSecurity` / `skip_security_check`?
- Upload проверен по размеру и расширениям через `CFile::CheckFile` / `CheckImageFile` до `SaveFile`?
- `unserialize` на внешние данные идет только после `CheckSerializedData` и с `allowed_classes => false`, либо контракт уже на JSON?
- SQL и SSRF не «решены» этим файлом вместо [query-execution.md](../../bitrix-best-practice-sql/rules/query-execution.md) и [http-client.md](http-client.md)?
