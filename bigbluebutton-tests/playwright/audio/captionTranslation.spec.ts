import { expect, Page as PlaywrightPage } from '@playwright/test';

import { elements as e } from '../core/elements';
import { readRows } from '../core/graphql';
import { endMeetings } from '../core/helpers';
import { ClientSettingsOverrides, Page } from '../core/page';
import { test } from '../core/setup/fixtures';
import { MultiUsers } from '../user/multiusers';
import { audioCaptionsOverrides, shimSpeechSynthesisVoices } from './audioCaptions';

const LANGUAGES = ['en-US', 'es-ES', 'fr-FR'];
const CAPTIONS = 'subscription { caption_history(order_by: { createdAt: asc }) { locale captionText } }';

interface CaptionRow {
  locale: string;
  captionText: string;
}

interface TranslatorShimWindow {
  say: (transcript: string, isFinal?: boolean) => boolean;
  translatorShim: { attempts: string[]; created: string[] };
}

const overrides = (enabled: boolean): ClientSettingsOverrides => {
  const settings = audioCaptionsOverrides('en-US') as {
    public: { app: { audioCaptions: ClientSettingsOverrides } };
  };
  settings.public.app.audioCaptions.translation = { enabled, languages: LANGUAGES };
  return settings;
};

// Stands in for Chrome's speech recognition and Translator, absent in the Playwright browsers:
// window.say() is what the speaker says, and "hello" is translated to "[es] hello". Like Chrome,
// it downloads each language model in response to a user gesture of its own. The first `failures`
// attempts fail, and the first `brokenTranslators` translators never translate, as happens in a
// Chrome that has just been installed.
async function shimSpeechAndTranslator(
  page: Pick<PlaywrightPage, 'addInitScript'>,
  { hasTranslator = true, failures = 0, brokenTranslators = 0 } = {},
): Promise<void> {
  await shimSpeechSynthesisVoices(page, LANGUAGES);
  await page.addInitScript(
    ([withTranslator, failedAttempts, broken]) => {
      interface Recognition {
        lang: string;
        onresult: ((event: unknown) => void) | null;
      }
      let running: Recognition | null = null;
      const setRunning = (recognition: Recognition) => {
        running = recognition;
      };
      class FakeSpeechRecognition implements Recognition {
        lang = '';

        onresult: ((event: unknown) => void) | null = null;

        start() {
          setRunning(this);
        }

        // eslint-disable-next-line class-methods-use-this
        stop() {
          running = null;
        }

        // eslint-disable-next-line class-methods-use-this
        abort() {
          running = null;
        }
      }

      const shim = { attempts: [] as string[], created: [] as string[] };
      let gestures = 0;
      ['click', 'keydown'].forEach((type) => {
        window.addEventListener(
          type,
          () => {
            gestures = 1;
            // Transient, as the browser's
            setTimeout(() => {
              gestures = 0;
            }, 100);
          },
          true,
        );
      });
      const downloaded = new Set<string>();
      const FakeTranslator = {
        availability: async () => 'downloadable',
        create: async ({ sourceLanguage, targetLanguage }: { sourceLanguage: string; targetLanguage: string }) => {
          const pair = `${sourceLanguage}-${targetLanguage}`;
          shim.attempts.push(pair);
          if (shim.attempts.length <= failedAttempts) throw new DOMException('Not ready', 'NotSupportedError');
          if (!downloaded.has(pair)) {
            if (gestures === 0) throw new DOMException('Requires a user gesture', 'NotAllowedError');
            gestures = 0;
            downloaded.add(pair);
          }
          shim.created.push(pair);
          const isBroken = shim.created.length <= broken;
          return {
            // The longer the text the sooner it is done, to tell whether the captions keep their order
            translate: async (text: string) => {
              if (isBroken) throw new DOMException('Other generic failures occurred.', 'UnknownError');
              await new Promise((resolve) => {
                setTimeout(resolve, Math.max(0, 300 - text.length * 10));
              });
              return `[${targetLanguage}] ${text}`;
            },
            destroy: () => {},
          };
        },
      };

      Object.assign(window, {
        SpeechRecognition: FakeSpeechRecognition,
        webkitSpeechRecognition: FakeSpeechRecognition,
        Translator: withTranslator ? FakeTranslator : undefined,
        translatorShim: shim,
        say: (transcript: string, isFinal = true) => {
          if (!running?.onresult) return false;
          const result = Object.assign([{ transcript }], { isFinal });
          running.onresult({ resultIndex: 0, results: [result], target: running });
          return true;
        },
      });
    },
    [hasTranslator, failures, brokenTranslators] as const,
  );
}

async function say(speaker: Page, transcript: string, isFinal = true): Promise<void> {
  await expect
    .poll(
      () =>
        speaker.page.evaluate(
          ([text, final]) => (window as unknown as TranslatorShimWindow).say(text as string, final as boolean),
          [transcript, isFinal] as const,
        ),
      { message: `the speech recognition should be running to hear "${transcript}"` },
    )
    .toBe(true);
}

const translatorRecord = (speaker: Page) =>
  speaker.page.evaluate(() => (window as unknown as TranslatorShimWindow).translatorShim);

async function captionsIn(page: Page, locale: string): Promise<string[]> {
  const rows = await readRows<CaptionRow>(page, CAPTIONS, 'caption_history');
  return rows.filter((row) => row.locale === locale).map((row) => row.captionText);
}

const captionLanguageItem = (page: Page, name: string) => page.page.getByRole('menuitem', { name, exact: true });

async function openCaptionLanguages(viewer: Page): Promise<void> {
  await viewer.page.getByRole('button', { name: 'Transcription settings' }).click();
  await expect(captionLanguageItem(viewer, 'English (USA)'), 'should list the spoken language').toBeVisible();
}

async function chooseCaptionLanguage(viewer: Page, name: string): Promise<void> {
  await openCaptionLanguages(viewer);
  await captionLanguageItem(viewer, name).click();
}

test.describe('Live caption translation', { tag: '@ci' }, () => {
  let multiUsers: MultiUsers;

  // A speaker with transcription in English, who has said "hello", and a viewer with captions on
  const start = async (
    {
      browser,
      context,
      page,
    }: { browser: MultiUsers['browser']; context: MultiUsers['context']; page: PlaywrightPage },
    testInfo: Parameters<Parameters<typeof test>[2]>[1],
    { enabled = true, hasTranslator = true, failures = 0, brokenTranslators = 0 } = {},
  ) => {
    multiUsers = new MultiUsers(browser, context);
    await shimSpeechAndTranslator(page, { hasTranslator, failures, brokenTranslators });
    await multiUsers.initModPage(page, {
      testInfo,
      shouldCloseAudioModal: false,
      clientSettingsOverrides: overrides(enabled),
    });
    await multiUsers.modPage.joinMicrophone();
    await say(multiUsers.modPage, 'hello');
    await multiUsers.initUserPage(await browser.newContext({ locale: 'en-US' }), {
      testInfo,
      clientSettingsOverrides: overrides(enabled),
    });
    await multiUsers.userPage.waitAndClick(e.startClosedCaptions);
    return { speaker: multiUsers.modPage, viewer: multiUsers.userPage };
  };

  test.afterEach(async ({ request }) => {
    if (multiUsers?.modPage?.meetingId) await endMeetings(request, [multiUsers.modPage.meetingId]);
  });

  test('Shows the captions in the language a viewer chose, in the order they were spoken', async ({
    browser,
    context,
    page,
  }, testInfo) => {
    const { speaker, viewer } = await start({ browser, context, page }, testInfo);

    await chooseCaptionLanguage(viewer, 'Spanish');
    await expect
      .poll(async () => (await translatorRecord(speaker)).attempts, { message: 'should want a Spanish translation' })
      .toContain('en-es');
    expect((await translatorRecord(speaker)).created, 'should not download anything without a gesture').toEqual([]);
    await speaker.press('Shift');
    await expect
      .poll(async () => (await translatorRecord(speaker)).created, { message: 'should translate after a key press' })
      .toEqual(['en-es']);

    await say(speaker, 'an interim', false);
    await say(speaker, 'one');
    await say(speaker, 'a much longer second sentence');
    await expect(viewer.page.locator(e.liveCaptions), 'should show the translation').toContainText(
      '[es] a much longer second sentence',
    );
    expect(await captionsIn(viewer, 'es-ES'), 'should translate the final captions only, in order').toEqual([
      '[es] one',
      '[es] a much longer second sentence',
    ]);
    expect(await captionsIn(viewer, 'en-US'), 'should keep the original captions').toEqual([
      'hello',
      'one',
      'a much longer second sentence',
    ]);
    expect(await captionsIn(viewer, 'fr-FR'), 'should not translate to a language nobody chose').toEqual([]);
  });

  test('Downloads one language model for each gesture', async ({ browser, context, page }, testInfo) => {
    const { speaker, viewer } = await start({ browser, context, page }, testInfo);
    await multiUsers.initUserPage2(await browser.newContext({ locale: 'en-US' }), {
      testInfo,
      clientSettingsOverrides: overrides(true),
    });
    const viewer2 = multiUsers.userPage2;
    await viewer2.waitAndClick(e.startClosedCaptions);

    await chooseCaptionLanguage(viewer, 'Spanish');
    await chooseCaptionLanguage(viewer2, 'French');
    await expect
      .poll(async () => (await translatorRecord(speaker)).attempts, { message: 'should want both translations' })
      .toEqual(expect.arrayContaining(['en-es', 'en-fr']));

    await speaker.press('Shift');
    await expect.poll(async () => (await translatorRecord(speaker)).created.length).toBe(1);
    await speaker.press('Shift');
    await expect
      .poll(async () => (await translatorRecord(speaker)).created.sort(), { message: 'should have both languages' })
      .toEqual(['en-es', 'en-fr']);

    await say(speaker, 'good morning');
    await expect(viewer.page.locator(e.liveCaptions)).toContainText('[es] good morning');
    await expect(viewer2.page.locator(e.liveCaptions)).toContainText('[fr] good morning');
  });

  test('Tries again when the browser was not ready to translate', async ({ browser, context, page }, testInfo) => {
    const { speaker, viewer } = await start({ browser, context, page }, testInfo, { failures: 2 });

    await chooseCaptionLanguage(viewer, 'Spanish');
    await expect.poll(async () => (await translatorRecord(speaker)).attempts.length).toBe(1);
    await speaker.press('Shift');
    await expect.poll(async () => (await translatorRecord(speaker)).attempts.length).toBe(2);
    await say(speaker, 'not yet');
    await expect(viewer.page.locator(e.liveCaptions)).toContainText('[inglés] not yet');
    await speaker.press('Shift');
    await expect.poll(async () => (await translatorRecord(speaker)).created).toEqual(['en-es']);
    await say(speaker, 'at last');
    await expect(viewer.page.locator(e.liveCaptions)).toContainText('[es] at last');
  });

  test('Replaces a translator that fails', async ({ browser, context, page }, testInfo) => {
    const { speaker, viewer } = await start({ browser, context, page }, testInfo, { brokenTranslators: 1 });

    await chooseCaptionLanguage(viewer, 'Spanish');
    await expect.poll(async () => (await translatorRecord(speaker)).attempts.length).toBe(1);
    await speaker.press('Shift');
    await expect.poll(async () => (await translatorRecord(speaker)).created.length).toBe(1);
    await say(speaker, 'lost');
    await expect.poll(async () => (await translatorRecord(speaker)).created.length).toBe(2);
    await say(speaker, 'translated');
    await expect(viewer.page.locator(e.liveCaptions)).toContainText('[es] translated');
    expect(await captionsIn(viewer, 'es-ES')).toEqual(['[inglés] lost', '[es] translated']);
  });

  test('Shows the labelled original when the browser of the speaker cannot translate', async ({
    browser,
    context,
    page,
  }, testInfo) => {
    const { speaker, viewer } = await start({ browser, context, page }, testInfo, { hasTranslator: false });

    await chooseCaptionLanguage(viewer, 'Spanish');
    // The speaker learns about the choice only a moment later
    await expect
      .poll(
        async () => {
          await say(speaker, 'still here');
          return captionsIn(viewer, 'es-ES');
        },
        { message: 'should tell the Spanish viewers in which language it is' },
      )
      .toContain('[inglés] still here');
    await expect(viewer.page.locator(e.liveCaptions)).toContainText('[inglés] still here');
    expect(await captionsIn(viewer, 'en-US'), 'should not label the original captions').toContain('still here');
    await chooseCaptionLanguage(viewer, 'English (USA)');
    await say(speaker, 'back to English');
    await expect(viewer.page.locator(e.liveCaptions)).toContainText('back to English');
  });

  test('Translates a viewer who cannot see the viewer who chose the language', async ({
    browser,
    context,
    page,
  }, testInfo) => {
    multiUsers = new MultiUsers(browser, context);
    await multiUsers.initModPage(page, {
      testInfo,
      createParameter: 'lockSettingsHideUserList=true',
      clientSettingsOverrides: overrides(true),
    });
    const speakerContext = await browser.newContext({ locale: 'en-US' });
    await shimSpeechAndTranslator(speakerContext);
    await multiUsers.initUserPage(speakerContext, {
      testInfo,
      fullName: 'Speaker',
      shouldCloseAudioModal: false,
      clientSettingsOverrides: overrides(true),
    });
    const speaker = multiUsers.userPage;
    await speaker.joinMicrophone();
    await say(speaker, 'hello');
    await multiUsers.initUserPage2(await browser.newContext({ locale: 'en-US' }), {
      testInfo,
      fullName: 'Reader',
      clientSettingsOverrides: overrides(true),
    });
    const reader = multiUsers.userPage2;
    await reader.waitAndClick(e.startClosedCaptions);
    await chooseCaptionLanguage(reader, 'Spanish');

    const users = await readRows<{ name: string }>(speaker, 'subscription { user { name } }', 'user');
    expect(
      users.map((user) => user.name),
      'the reader should be hidden from the speaker',
    ).not.toContain('Reader');
    await expect
      .poll(async () => (await translatorRecord(speaker)).attempts, { message: 'should want a Spanish translation' })
      .toContain('en-es');
    await speaker.press('Shift');
    await expect.poll(async () => (await translatorRecord(speaker)).created).toEqual(['en-es']);
    await say(speaker, 'from a viewer');
    await expect(reader.page.locator(e.liveCaptions)).toContainText('[es] from a viewer');
  });

  test('Offers only the spoken languages when it is disabled', async ({ browser, context, page }, testInfo) => {
    const { speaker, viewer } = await start({ browser, context, page }, testInfo, { enabled: false });

    await openCaptionLanguages(viewer);
    await expect(captionLanguageItem(viewer, 'Spanish')).toHaveCount(0);
    await speaker.press('Shift');
    await say(speaker, 'only English');
    await expect.poll(() => captionsIn(viewer, 'en-US')).toContain('only English');
    expect((await translatorRecord(speaker)).attempts).toEqual([]);
  });
});
