<?php

use App\Models\User;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;

$accountRoot = getenv('TICKBASE_ACCOUNT_ROOT') ?: __DIR__.'/../../../../../tickbase/apps/account';
$accountRoot = realpath($accountRoot);

if (
    PHP_SAPI !== 'cli'
    || getenv('APP_ENV') !== 'local'
    || ! preg_match('#/\.agent-tmp/T-20261216-29/passkey-[\w-]+/browser\.sqlite$#D', (string) getenv('DB_DATABASE'))
    || $accountRoot === false
    || ! is_file($accountRoot.'/vendor/autoload.php')
    || ! is_file($accountRoot.'/bootstrap/app.php')
) {
    fwrite(STDERR, "passkey-account-kernel guard failed\n");
    exit(1);
}

require $accountRoot.'/vendor/autoload.php';
$app = require $accountRoot.'/bootstrap/app.php';
$kernel = $app->make(Kernel::class);
$kernel->bootstrap();

if (
    ! $app->environment('local')
    || config('database.default') !== 'sqlite'
    || config('database.connections.sqlite.database') !== getenv('DB_DATABASE')
    || config('database.connections.sqlite.url')
    || config('mail.default') !== 'array'
    || config('passkeys.relying_party_id') !== 'localhost'
    || ! in_array((string) getenv('PASSKEYS_DASHBOARD_ORIGIN'), (array) config('passkeys.allowed_origins'), true)
    || ! in_array((string) getenv('PASSKEYS_NEWS_ORIGIN'), (array) config('passkeys.allowed_origins'), true)
    || config('passkeys.origins.news.origin') !== getenv('PASSKEYS_NEWS_ORIGIN')
    || config('passkeys.origins.news.enabled') !== true
    || config('passkeys.origins.news.login') !== true
) {
    fwrite(STDERR, "passkey-account-kernel config guard failed\n");
    exit(1);
}

$input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
$action = $input['action'] ?? '';

if ($action === 'init') {
    if (filesize(getenv('DB_DATABASE')) !== 0 || Artisan::call('migrate', ['--no-interaction' => true]) !== 0) {
        fwrite(STDERR, "passkey-account-kernel init failed\n");
        exit(1);
    }

    $users = [
        User::factory()->create([
            'name' => 'Passkey Tester',
            'email' => 'passkey@example.test',
            'password' => 'passkey-password',
            'email_verified_at' => now(),
            'is_active' => true,
        ]),
        User::factory()->create([
            'name' => 'Second Reader',
            'email' => 'second@example.test',
            'password' => 'second-password',
            'email_verified_at' => now(),
            'is_active' => true,
        ]),
    ];

    echo json_encode([
        'ok' => true,
        'users' => array_map(fn (User $user): array => [
            'id' => (string) $user->getKey(),
            'email' => $user->email,
            'name' => $user->name,
        ], $users),
    ], JSON_THROW_ON_ERROR);
    exit;
}

if ($action === 'passkeys') {
    $keys = DB::table('passkeys')
        ->orderBy('id')
        ->get(['id', 'name', 'user_id'])
        ->map(fn (object $row): array => [
            'id' => (int) $row->id,
            'name' => (string) $row->name,
            'user_id' => (string) $row->user_id,
        ])
        ->all();

    echo json_encode(['ok' => true, 'keys' => $keys], JSON_THROW_ON_ERROR);
    exit;
}

if ($action !== 'request') {
    fwrite(STDERR, "passkey-account-kernel unknown action\n");
    exit(1);
}

$accountOrigin = (string) getenv('PASSKEYS_DASHBOARD_ORIGIN');
$request = Request::create(
    $accountOrigin.($input['path'] ?? '/'),
    $input['method'] ?? 'GET',
    [],
    $input['cookies'] ?? [],
    [],
    [],
    $input['body'] ?? '',
);
$request->headers->add($input['headers'] ?? []);
$response = $kernel->handle($request);
$kernel->terminate($request, $response);

$subjects = collect(Mail::mailer('array')->getSymfonyTransport()->messages())
    ->map(fn ($message): string => (string) $message->getOriginalMessage()->getSubject())
    ->values()
    ->all();

$cookies = array_map(fn ($cookie): array => [
    'name' => $cookie->getName(),
    'value' => rawurlencode($cookie->getValue()),
    'expires' => $cookie->getExpiresTime(),
    'httpOnly' => $cookie->isHttpOnly(),
    'secure' => $cookie->isSecure(),
    'sameSite' => $cookie->getSameSite() ?: 'lax',
], $response->headers->getCookies());

$headers = [];
foreach ($response->headers->all() as $name => $values) {
    if (in_array(strtolower($name), ['set-cookie', 'content-length', 'transfer-encoding', 'connection'], true)) {
        continue;
    }
    $headers[$name] = implode(', ', $values);
}

echo json_encode([
    'status' => $response->getStatusCode(),
    'body' => $response->getContent(),
    'headers' => $headers,
    'cookies' => $cookies,
    'subjects' => $subjects,
], JSON_THROW_ON_ERROR);
