<?php

namespace Tests\Feature\Digests;

use App\Jobs\GenerateDigestEdition;
use App\Models\DigestEdition;
use App\Services\Digests\DigestEditionFreezer;
use App\Services\Digests\DigestGenerator;
use App\Services\Digests\DigestInputRepository;
use Carbon\CarbonImmutable;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;
use Tests\TestCase;

class DigestGenerationTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Schema::create('public_events', function (Blueprint $table): void {
            $table->uuid('id')->primary();
            $table->uuid('upstream_event_id');
            $table->string('severity');
            $table->integer('relevance_score')->nullable();
            $table->timestampTz('event_time')->nullable();
            $table->timestampTz('public_content_ready_at')->nullable();
            $table->timestampTz('invalidated_at')->nullable();
            $table->string('invalidation_kind')->nullable();
            $table->string('invalidation_reason')->nullable();
            $table->json('route_metadata');
            $table->string('content_category')->nullable();
            $table->boolean('is_visible')->default(true);
        });
        Schema::create('public_events_translations', function (Blueprint $table): void {
            $table->uuid('public_event_id');
            $table->string('language');
            $table->text('title')->nullable();
            $table->text('summary')->nullable();
        });
    }

    public function test_freeze_uses_stable_order_deduplicates_and_snapshots_inputs(): void
    {
        Queue::fake();
        config(['notification.digest.input_limit' => 2]);
        $start = CarbonImmutable::parse('2026-09-10 00:00:00 UTC');
        $firstUpstream = (string) Str::uuid();
        $expected = $this->event('A', 80, $start->addHour(), ['geopolitics'], $firstUpstream);
        $this->event('A', 70, $start->addHours(2), ['geopolitics'], $firstUpstream);
        $second = $this->event('B', 100, $start->addHours(3), ['geopolitics']);
        $this->event('C', 99, $start->addHours(4), ['geopolitics']);
        $this->event('S', 100, $start->addHours(5), ['energy']);
        $this->event('S', 100, $start->addHours(6), ['geopolitics'], eventTime: $start->subDays(2));
        $withoutSummary = $this->event('S', 100, $start->addHours(7), ['geopolitics']);
        DB::table('public_events_translations')->where('public_event_id', $withoutSummary)->delete();

        $edition = app(DigestEditionFreezer::class)->freeze('geopolitics', $start, $start->addDay());

        $this->assertSame([$expected, $second], $edition->events()->pluck('public_event_id')->all());
        $this->assertSame(2, $edition->input_count);
        $this->assertTrue($edition->coverage_truncated);
        $this->assertSame('English '.$expected, $edition->events()->first()->input_payload['summaries']['en']);
        Queue::assertPushed(GenerateDigestEdition::class, fn ($job): bool => $job->editionId === $edition->id);

        $same = app(DigestEditionFreezer::class)->freeze('geopolitics', $start, $start->addDay());
        $this->assertSame($edition->id, $same->id);
        Queue::assertPushed(GenerateDigestEdition::class, 1);
    }

    public function test_legacy_category_fallback_only_applies_without_routed_domains(): void
    {
        $start = CarbonImmutable::parse('2026-09-10 00:00:00 UTC');
        $legacy = $this->event('A', 80, $start->addHour(), ['energy']);
        $unknown = $this->event('A', 80, $start->addHours(2), ['energy']);
        $routed = $this->event('A', 80, $start->addHours(3), ['energy']);

        DB::table('public_events')->where('id', $legacy)->update([
            'route_metadata' => '{}', 'content_category' => 'military',
        ]);
        DB::table('public_events')->where('id', $unknown)->update([
            'route_metadata' => '{}', 'content_category' => 'other',
        ]);
        DB::table('public_events')->where('id', $routed)->update([
            'content_category' => 'military',
        ]);

        $selection = app(DigestInputRepository::class)->select('geopolitics', $start, $start->addDay(), 20);

        $this->assertSame([$legacy], array_map(fn ($event): string => $event->id, $selection['events']));
    }

    public function test_generator_publishes_citation_checked_english_and_chinese(): void
    {
        config([
            'notification.digest.model.api_key' => 'secret',
            'notification.digest.model.name' => 'model-test',
            'notification.digest.model.base_url' => 'https://model.test/v1',
        ]);
        $eventId = (string) Str::uuid();
        $edition = $this->edition($eventId);
        Http::fakeSequence()
            ->push($this->modelResponse('Daily energy', 'Overview', $eventId))
            ->push($this->modelResponse('每日能源', '摘要', $eventId));

        $delay = app(DigestGenerator::class)->generate($edition->id);

        $this->assertNull($delay);
        $edition->refresh()->load('translations');
        $this->assertSame('published', $edition->status);
        $this->assertSame(['en', 'zh-Hant'], $edition->translations->pluck('language')->sort()->values()->all());
        $this->assertNotNull($edition->published_at);
        $this->assertSame(22, $edition->model_prompt_tokens);
        $this->assertSame(14, $edition->model_completion_tokens);
        $this->assertSame(['request-test'], $edition->model_request_ids);
        $this->assertGreaterThanOrEqual(0, $edition->model_latency_ms);
        Http::assertSentCount(2);
        Http::assertSent(fn ($request): bool => $request->url() === 'https://model.test/v1/chat/completions'
            && $request['reasoning_effort'] === 'low'
            && $request['response_format']['type'] === 'json_schema'
            && $request['response_format']['json_schema']['strict'] === true);
    }

    public function test_openai_driver_uses_completion_cap_and_omits_unsupported_fields(): void
    {
        $this->configureOpenAiDigest();
        $eventId = (string) Str::uuid();
        $edition = $this->edition($eventId);
        Http::fakeSequence()
            ->push($this->modelResponse('Daily energy', 'Overview', $eventId))
            ->push($this->modelResponse('每日能源', '摘要', $eventId));

        $this->assertNull(app(DigestGenerator::class)->generate($edition->id));

        $edition->refresh();
        $this->assertSame('published', $edition->status);
        $this->assertSame('openai', $edition->model_provider);
        $this->assertSame('gpt-6-luna', $edition->model_name);
        $this->assertSame(22, $edition->model_prompt_tokens);
        $this->assertSame(14, $edition->model_completion_tokens);
        Http::assertSentCount(2);
        Http::assertSent(function ($request): bool {
            $data = $request->data();
            $schema = $data['response_format']['json_schema']['schema'];
            $eventIds = $schema['properties']['developments']['items']['properties']['event_ids'];

            return $request->url() === 'https://api.openai.test/v1/chat/completions'
                && $request->hasHeader('Authorization', 'Bearer openai-secret')
                && ! $request->hasHeader('HTTP-Referer')
                && ! $request->hasHeader('X-Title')
                && $data['model'] === 'gpt-6-luna'
                && $data['max_completion_tokens'] === 1234
                && $data['reasoning_effort'] === 'medium'
                && ! array_key_exists('max_tokens', $data)
                && ! array_key_exists('temperature', $data)
                && ! array_key_exists('provider', $data)
                && ! array_key_exists('reasoning', $data)
                && ! array_key_exists('uniqueItems', $eventIds)
                && $data['response_format']['json_schema']['strict'] === true;
        });
    }

    public function test_openai_driver_records_request_id_header_and_usage(): void
    {
        $this->configureOpenAiDigest();
        $eventId = (string) Str::uuid();
        $edition = $this->edition($eventId);
        $first = $this->modelResponse('Daily energy', 'Overview', $eventId);
        unset($first['id']);
        $second = $this->modelResponse('每日能源', '摘要', $eventId);
        unset($second['id']);
        Http::fakeSequence()
            ->push($first, 200, ['x-request-id' => 'openai-header-request'])
            ->push($second, 200, ['x-request-id' => 'openai-header-request']);

        app(DigestGenerator::class)->generate($edition->id);

        $edition->refresh();
        $this->assertSame('published', $edition->status);
        $this->assertSame(['openai-header-request'], $edition->model_request_ids);
        $this->assertSame(22, $edition->model_prompt_tokens);
        $this->assertSame(14, $edition->model_completion_tokens);
    }

    public function test_openai_driver_reports_truncated_output(): void
    {
        $this->configureOpenAiDigest();
        $eventId = (string) Str::uuid();
        $edition = $this->edition($eventId);
        $response = $this->modelResponse('Daily energy', 'Overview', $eventId);
        $response['choices'][0]['finish_reason'] = 'length';
        Http::fakeSequence()->push($response);

        $this->assertSame(60, app(DigestGenerator::class)->generate($edition->id));

        $edition->refresh();
        $this->assertSame('frozen', $edition->status);
        $this->assertSame('digest_model_output_truncated', $edition->error_code);
    }

    public function test_openai_driver_reports_refusal(): void
    {
        $this->configureOpenAiDigest();
        $eventId = (string) Str::uuid();
        $edition = $this->edition($eventId);
        $response = $this->modelResponse('Daily energy', 'Overview', $eventId);
        $response['choices'][0]['message']['content'] = null;
        $response['choices'][0]['message']['refusal'] = 'I cannot help with that.';
        Http::fakeSequence()->push($response);

        $this->assertSame(60, app(DigestGenerator::class)->generate($edition->id));

        $edition->refresh();
        $this->assertSame('frozen', $edition->status);
        $this->assertSame('digest_model_refused', $edition->error_code);
    }

    public function test_freeze_excludes_headline_only_event_without_a_summary(): void
    {
        Queue::fake();
        $start = CarbonImmutable::parse('2026-09-10 00:00:00 UTC');
        $eventId = $this->event('A', 90, $start->addHour(), ['geopolitics']);
        DB::table('public_events_translations')->where('public_event_id', $eventId)->update([
            'title' => 'Headline without supporting summary',
            'summary' => '   ',
        ]);

        $edition = app(DigestEditionFreezer::class)->freeze('geopolitics', $start, $start->addDay());

        $this->assertSame('no_content', $edition->status);
        $this->assertSame(0, $edition->input_count);
        $this->assertDatabaseCount('digest_edition_events', 0);
        Queue::assertNothingPushed();
    }

    public function test_freeze_keeps_partial_language_event_without_snapshotting_empty_summary(): void
    {
        Queue::fake();
        $start = CarbonImmutable::parse('2026-09-10 00:00:00 UTC');
        $eventId = $this->event('A', 90, $start->addHour(), ['geopolitics']);
        DB::table('public_events_translations')->where('public_event_id', $eventId)->update(['summary' => '   ']);
        DB::table('public_events_translations')->insert([
            'public_event_id' => $eventId,
            'language' => 'zh-Hant',
            'title' => '只有部分語言有摘要',
            'summary' => '這是一筆可供摘要模型使用的繁體中文摘要。',
        ]);

        $edition = app(DigestEditionFreezer::class)->freeze('geopolitics', $start, $start->addDay());

        $this->assertSame('frozen', $edition->status);
        $this->assertSame(1, $edition->input_count);
        $this->assertSame(
            ['zh-Hant' => '這是一筆可供摘要模型使用的繁體中文摘要。'],
            $edition->events()->sole()->input_payload['summaries'],
        );
        Queue::assertPushed(GenerateDigestEdition::class, 1);
    }

    public function test_generator_retries_invalid_citations_until_fixed_deadline(): void
    {
        config(['notification.digest.model.api_key' => 'secret', 'notification.digest.model.name' => 'model-test']);
        $eventId = (string) Str::uuid();
        $edition = $this->edition($eventId);
        Http::fakeSequence()->push($this->modelResponse('Title', 'Overview', (string) Str::uuid()));

        $this->assertSame(60, app(DigestGenerator::class)->generate($edition->id));
        $edition->refresh();
        $this->assertSame('frozen', $edition->status);
        $this->assertSame('digest_citation_invalid', $edition->error_code);
        $this->assertSame(1, $edition->generation_attempt_count);
    }

    public function test_expired_queue_job_marks_frozen_edition_failed_before_handle_runs(): void
    {
        $eventId = (string) Str::uuid();
        $edition = $this->edition($eventId);
        $edition->update(['deadline_at' => now('UTC')->subMinute()]);

        (new GenerateDigestEdition($edition->id))->failed(new RuntimeException('job expired'));

        $edition->refresh();
        $this->assertSame('failed', $edition->status);
        $this->assertSame('generation_deadline_expired', $edition->error_code);
    }

    public function test_generator_rejects_translation_that_changes_citations(): void
    {
        config(['notification.digest.model.api_key' => 'secret', 'notification.digest.model.name' => 'model-test']);
        $firstEventId = (string) Str::uuid();
        $secondEventId = (string) Str::uuid();
        $edition = $this->edition($firstEventId);
        $edition->events()->create([
            'public_event_id' => $secondEventId,
            'upstream_event_id' => (string) Str::uuid(),
            'position' => 2,
            'input_payload' => ['event_id' => $secondEventId, 'summaries' => ['en' => 'Second source summary']],
        ]);
        Http::fakeSequence()
            ->push($this->modelResponse('Daily energy', 'Overview', $firstEventId))
            ->push($this->modelResponse('每日能源', '摘要', $secondEventId));

        $this->assertSame(60, app(DigestGenerator::class)->generate($edition->id));
        $this->assertSame('digest_translation_citations_mismatch', $edition->fresh()->error_code);
    }

    public function test_manual_command_can_dry_run_and_generate_without_dispatching_a_job(): void
    {
        Queue::fake();
        CarbonImmutable::setTestNow('2026-09-11 00:20:00 UTC');
        $start = CarbonImmutable::parse('2026-09-10 00:00:00 UTC');
        $eventId = $this->event('A', 90, $start->addHour(), ['energy']);

        $this->artisan('digest:generate', ['--date' => '2026-09-10', '--topic' => ['energy'], '--dry-run' => true])
            ->expectsOutputToContain('Digest window: 2026-09-10 UTC')
            ->assertSuccessful();
        $this->assertDatabaseCount('digest_editions', 0);

        config([
            'notification.digest.model.api_key' => 'secret',
            'notification.digest.model.name' => 'model-test',
            'notification.digest.model.base_url' => 'https://model.test/v1',
        ]);
        Http::fakeSequence()
            ->push($this->modelResponse('Daily energy', 'Overview', $eventId))
            ->push($this->modelResponse('每日能源', '摘要', $eventId));

        $this->artisan('digest:generate', ['--date' => '2026-09-10', '--topic' => ['energy']])
            ->assertSuccessful();

        $this->assertDatabaseCount('digest_editions', 1);
        $this->assertSame('published', DigestEdition::query()->sole()->status);
        Queue::assertNotPushed(GenerateDigestEdition::class);
        CarbonImmutable::setTestNow();
    }

    public function test_digest_driver_env_semantics_match_the_shared82_preflight(): void
    {
        // shared82.py accepts an omitted key and an explicit openrouter/openai
        // value, and rejects an empty-but-present value; Laravel must agree.
        $this->assertSame('openrouter', $this->digestDriverFromEnv(null));
        $this->assertSame('', $this->digestDriverFromEnv(''));
        $this->assertSame('openrouter', $this->digestDriverFromEnv('openrouter'));
        $this->assertSame('openai', $this->digestDriverFromEnv('openai'));
    }

    public function test_empty_digest_driver_fails_closed_before_any_model_call(): void
    {
        config([
            'notification.digest.model.driver' => '',
            'notification.digest.model.api_key' => 'secret',
            'notification.digest.model.name' => 'model-test',
            'notification.digest.model.base_url' => 'https://model.test/v1',
        ]);
        Http::fake();
        $edition = $this->edition((string) Str::uuid());

        $this->assertSame(60, app(DigestGenerator::class)->generate($edition->id));
        $this->assertSame('frozen', $edition->fresh()->status);
        $this->assertSame('digest_model_driver_invalid', $edition->fresh()->error_code);
        Http::assertNothingSent();
    }

    public function test_missing_digest_driver_defaults_to_the_openrouter_route(): void
    {
        $this->assertOpenRouterPublish(null);
    }

    public function test_explicit_openrouter_digest_driver_uses_the_openrouter_route(): void
    {
        $this->assertOpenRouterPublish('openrouter');
    }

    private function assertOpenRouterPublish(?string $driver): void
    {
        $settings = [
            'provider' => 'openrouter',
            'base_url' => 'https://model.test/v1',
            'api_key' => 'secret',
            'name' => 'model-test',
        ];
        if ($driver !== null) {
            $settings['driver'] = $driver;
        }
        config(['notification.digest.model' => $settings]);
        $eventId = (string) Str::uuid();
        $edition = $this->edition($eventId);
        Http::fakeSequence()
            ->push($this->modelResponse('Daily energy', 'Overview', $eventId))
            ->push($this->modelResponse('每日能源', '摘要', $eventId));

        $this->assertNull(app(DigestGenerator::class)->generate($edition->id));
        $this->assertSame('published', $edition->fresh()->status);
        Http::assertSent(fn ($request): bool => $request->url() === 'https://model.test/v1/chat/completions'
            && $request['temperature'] === 0.2
            && $request['max_tokens'] === 1800
            && ! isset($request['max_completion_tokens']));
    }

    private function configureOpenAiDigest(): void
    {
        config([
            'notification.digest.model.driver' => 'openai',
            'notification.digest.model.openai.api_key' => 'openai-secret',
            'notification.digest.model.openai.name' => 'gpt-6-luna',
            'notification.digest.model.openai.base_url' => 'https://api.openai.test/v1',
            'notification.digest.model.openai.reasoning_effort' => 'medium',
            'notification.digest.model.openai.max_output_tokens' => 1234,
        ]);
    }

    /** Resolve the config-file driver for a synthetic environment value; null omits the key. */
    private function digestDriverFromEnv(?string $value): mixed
    {
        $saved = [];
        foreach (['_ENV', '_SERVER'] as $bag) {
            $saved[$bag] = [
                array_key_exists('DIGEST_MODEL_DRIVER', $GLOBALS[$bag]),
                $GLOBALS[$bag]['DIGEST_MODEL_DRIVER'] ?? null,
            ];
            if ($value === null) {
                unset($GLOBALS[$bag]['DIGEST_MODEL_DRIVER']);
            } else {
                $GLOBALS[$bag]['DIGEST_MODEL_DRIVER'] = $value;
            }
        }

        try {
            return (require config_path('notification.php'))['digest']['model']['driver'];
        } finally {
            foreach ($saved as $bag => [$existed, $old]) {
                if ($existed) {
                    $GLOBALS[$bag]['DIGEST_MODEL_DRIVER'] = $old;
                } else {
                    unset($GLOBALS[$bag]['DIGEST_MODEL_DRIVER']);
                }
            }
        }
    }

    private function event(string $severity, int $score, CarbonImmutable $readyAt, array $domains, ?string $upstreamId = null, ?CarbonImmutable $eventTime = null): string
    {
        $id = (string) Str::uuid();
        DB::table('public_events')->insert([
            'id' => $id,
            'upstream_event_id' => $upstreamId ?? (string) Str::uuid(),
            'severity' => $severity,
            'relevance_score' => $score,
            'event_time' => $eventTime,
            'public_content_ready_at' => $readyAt,
            'route_metadata' => json_encode(['primary_domain' => $domains[0], 'matched_domains' => $domains]),
            'is_visible' => true,
        ]);
        DB::table('public_events_translations')->insert([
            'public_event_id' => $id, 'language' => 'en', 'summary' => 'English '.$id,
        ]);

        return $id;
    }

    private function edition(string $eventId): DigestEdition
    {
        $edition = DigestEdition::query()->create([
            'topic' => 'energy',
            'window_start' => now('UTC')->subDay(),
            'window_end' => now('UTC'),
            'cutoff_at' => now('UTC'),
            'deadline_at' => now('UTC')->addHour(),
            'status' => 'frozen',
            'input_count' => 1,
            'coverage_truncated' => false,
        ]);
        $edition->events()->create([
            'public_event_id' => $eventId,
            'upstream_event_id' => (string) Str::uuid(),
            'position' => 1,
            'input_payload' => ['event_id' => $eventId, 'summaries' => ['en' => 'Source summary']],
        ]);

        return $edition;
    }

    /** @return array<string, mixed> */
    private function modelResponse(string $title, string $overview, string $eventId): array
    {
        return [
            'id' => 'request-test',
            'usage' => ['prompt_tokens' => 11, 'completion_tokens' => 7],
            'choices' => [['message' => ['content' => json_encode([
                'title' => $title,
                'overview' => $overview,
                'developments' => [['text' => 'Development', 'event_ids' => [$eventId]]],
            ], JSON_THROW_ON_ERROR)]]],
        ];
    }
}
