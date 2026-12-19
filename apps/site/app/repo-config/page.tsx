import { CATEGORIES, CATEGORY_ICON_NAMES, catalogGroupKeys, ORG_CONFIG_PATHS, REPO_CONFIG_PATH } from '@geld/core';
import { REVIEW_BOTS } from '@geld/review/bots';
import type { Metadata } from 'next';
import Link from 'next/link';

import { TriangleAlertIcon } from 'lucide-react';

import { ExternalLink } from '@/components/external-link';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/ui/accordion';
import { PageIntro, Prose } from '@/components/section';
import { SubBar } from '@/components/sub-bar';
import { REPO_URL } from '@/lib/site';

export const metadata: Metadata = {
  title: 'Repository config',
  description: 'Every key a repository can set in .github/geld.yml, its valid values, and how the file is applied — rendered from the same catalogs the extension ships.',
  alternates: { canonical: '/repo-config' },
};

const SECTIONS = [
  { id: 'where', label: 'Where it lives' },
  { id: 'version', label: 'version' },
  { id: 'categories', label: 'categories' },
  { id: 'groups', label: 'groups' },
  { id: 'categoryPatterns', label: 'categoryPatterns' },
  { id: 'customCategories', label: 'customCategories' },
  { id: 'reviewBots', label: 'reviewBots' },
  { id: 'customBots', label: 'customBots' },
  { id: 'review', label: 'review' },
  { id: 'rejected', label: 'What is rejected' },
  { id: 'applied', label: 'How it is applied' },
] as const;

const EXAMPLE = `# ${REPO_CONFIG_PATH}
version: 1

categories:
  docs: true                     # hide docs here, even for people who keep them
  stories: true

groups:
  tests/snapshots: false         # but always show snapshot changes

categoryPatterns:
  generated:
    - src/api/__generated__/**
    - "!src/api/__generated__/README.md"

customCategories:
  - id: custom:fixtures
    title: Fixtures
    icon: package
    patterns:
      - fixtures/**
    noun: fixture

reviewBots:
  - coderabbit
  - greptile

customBots:
  - login: my-reviewer[bot]      # a review bot of your own
    name: My Reviewer
    checks: Internal code review
    triggers: "@my-reviewer review"
    reactions:                   # how it answers a trigger comment
      running: eyes
      done: "+1"
      failed: confused

review:
  resolveOnFix: false            # reviewers resolve threads themselves
`;

const OLD_EXTRA_BOTS = `# .github/workflows/geld.yml, the Geld Action's step
- uses: brandonmcconnell/geld/apps/action@main
  with:
    github-token: \${{ secrets.GITHUB_TOKEN }}
    extra-bots: "my-reviewer[bot]: Internal code review, other-bot[bot]"`;

const NEW_CUSTOM_BOTS = `# ${REPO_CONFIG_PATH}
customBots:
  - login: my-reviewer[bot]
    checks: Internal code review
  - login: other-bot[bot]`;

/** The deprecation note for the Action's `extra-bots` input, which `customBots` replaces, with how the old input read. */
function ExtraBotsDeprecation() {
  return (
    <aside role="note" aria-label="extra-bots is deprecated" className="my-6 border bg-muted/30 px-4 pt-3">
      <p className="!my-0 flex items-center gap-2 font-semibold text-foreground">
        <TriangleAlertIcon aria-hidden="true" className="size-4 shrink-0" />
        Replaces the Action&apos;s <code>extra-bots</code> input
      </p>
      <p className="!mt-2 !mb-1">
        The Geld Action&apos;s <code>extra-bots</code> input is deprecated and will be removed in a later version. Declare those bots here instead.
        The extension reads them on every page, the Action reads them too, and they can name triggers and reactions. While both name a bot, its
        entry here wins.
      </p>
      <Accordion>
        <AccordionItem value="extra-bots">
          <AccordionTrigger>How extra-bots worked</AccordionTrigger>
          <AccordionContent>
            <p className="!mt-0">
              It was set in the Action&apos;s step of the workflow file: a comma-separated list of logins, each optionally followed by the check that
              tracks its review. The Action&apos;s summary read those bots as review bots, so they showed under <strong>Review bots</strong> while the
              digest was drawn from a current summary. The extension never read them from the page and could not offer them in Request a review.
            </p>
            <pre>
              <code>{OLD_EXTRA_BOTS}</code>
            </pre>
            <p>The same bots here:</p>
            <pre className="!mb-0">
              <code>{NEW_CUSTOM_BOTS}</code>
            </pre>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </aside>
  );
}

/** `code` with the page's chip look, for ids and values in the tables. */
function Code({ children }: { readonly children: React.ReactNode }) {
  return <code className="code-chip">{children}</code>;
}

function KeyTable({ rows, head, ariaLabel }: { readonly rows: ReadonlyArray<readonly [React.ReactNode, React.ReactNode]>; readonly head: readonly [string, string]; readonly ariaLabel: string }) {
  return (
    <div className="my-6 overflow-x-auto border">
      <table className="w-full text-left text-sm" aria-label={ariaLabel}>
        <thead className="bg-muted/50 text-xs tracking-wide text-muted-foreground uppercase">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              {head[0]}
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              {head[1]}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([key, value], index) => (
            <tr key={index} className="border-t align-top">
              <td className="px-4 py-2 font-mono text-[0.8125rem] whitespace-nowrap">{key}</td>
              <td className="px-4 py-2 leading-6 text-foreground/90">{value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function RepoConfigPage() {
  const groupKeys = catalogGroupKeys();
  const requestable = REVIEW_BOTS.filter((bot) => bot.triggers.length > 0);
  return (
    <>
      <PageIntro
        eyebrow="Repository config"
        title="One file, every reviewer."
        description={
          <>
            A repository can configure Geld for everyone who reviews it by committing <code className="code-chip">{REPO_CONFIG_PATH}</code>. This page
            lists every key the file accepts and every valid value, generated from{' '}
            <ExternalLink href={`${REPO_URL}/blob/main/packages/core/src/repo-config.ts`} className="underline underline-offset-3 hover:text-foreground">
              <code className="font-mono text-[0.9em]">@geld/core</code>
            </ExternalLink>{' '}
            and the review-bot registry the extension ships, so it cannot drift from what is actually accepted.
          </>
        }
      />

      <SubBar aria-label="Keys" className="py-3">
        <ul className="container-site flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {SECTIONS.map((section) => (
            <li key={section.id} className="shrink-0">
              <a
                href={`#${section.id}`}
                className="geld-corners geld-cut-[7px] inline-block border bg-background/60 px-3 py-1 font-mono text-sm whitespace-nowrap text-foreground/80 hover:border-foreground hover:bg-background hover:text-foreground"
              >
                {section.label}
              </a>
            </li>
          ))}
        </ul>
      </SubBar>

      <div className="container-site pt-12 pb-24">
        <Prose>
          <h2 id="where">Where it lives</h2>
          <p>
            <code>{REPO_CONFIG_PATH}</code> on the default branch of the repository. An organisation puts its defaults in its public{' '}
            <code>.github</code> repository (<code>acme/.github</code>, where GitHub reads default community files from), as{' '}
            {ORG_CONFIG_PATHS.map((path, index) => (
              <span key={path}>
                {index > 0 ? ' or ' : ''}
                <code>{path}</code>
              </span>
            ))}
            ; the first that exists is used, and a repository&apos;s own file is layered on top. The file is YAML with the keys below; keys Geld does not
            know are ignored, so a newer Geld can accept more without an older one reporting an error. A full example:
          </p>
          <pre>
            <code>{EXAMPLE}</code>
          </pre>

          <h2 id="version">
            <code>version</code>
          </h2>
          <p>
            Optional. The only accepted value is <code>1</code>. Any other value is reported as a problem and the file is not applied.
          </p>

          <h2 id="categories">
            <code>categories</code>
          </h2>
          <p>
            A mapping of category id to <code>true</code> (hide these files for everyone reviewing here) or <code>false</code> (never hide them here, even for
            people who have the category on). The repository&apos;s value wins over each reviewer&apos;s own switch for the categories it names and leaves the
            rest alone. Ids are the built-in ones below and, once defined under <code>customCategories</code>, <code>custom:&lt;slug&gt;</code> ids. The
            patterns behind each built-in category are on the <Link href="/patterns">Patterns</Link> page.
          </p>
        </Prose>
        <KeyTable
          head={['Category id', 'What it hides']}
          ariaLabel="Built-in category ids"
          rows={CATEGORIES.map((category) => [
            <Code key={category.id}>{category.id}</Code>,
            <>
              <strong className="font-semibold text-foreground">{category.title}</strong>
              {category.defaultEnabled ? ' (on by default)' : ''}. {category.groups.length} {category.groups.length === 1 ? 'group' : 'groups'}.
            </>,
          ])}
        />

        <Prose>
          <h2 id="groups">
            <code>groups</code>
          </h2>
          <p>
            A mapping of <code>category/group</code> to <code>true</code> or <code>false</code>: the off-switch for one pattern group inside a built-in category,
            for everyone. A group is only consulted while its category is on. The keys are every group of every built-in category:
          </p>
          <ul className="my-4 flex flex-wrap gap-1.5 !list-none !pl-0" aria-label="Pattern group keys">
            {groupKeys.map((key) => (
              <li key={key} className="!my-0">
                <code className="code-chip">{key}</code>
              </li>
            ))}
          </ul>

          <h2 id="categoryPatterns">
            <code>categoryPatterns</code>
          </h2>
          <p>
            A mapping of built-in category id to a list of extra pattern lines for that category. Lines use gitignore semantics (a pattern without a slash
            matches a file name at any depth, a trailing slash a directory and everything in it, <code>**</code> spans directories, <code>{'{a,b}'}</code>{' '}
            expands alternatives); a line starting with <code>!</code> rescues a path the category would otherwise hide, and a line of the form{' '}
            <code>[owner/repo]</code> scopes the lines after it to one repository (<code>[*]</code> returns to everywhere). Every pattern is compiled when
            the file is read; one that does not compile is reported with its line.
          </p>

          <h2 id="customCategories">
            <code>customCategories</code>
          </h2>
          <p>A list of categories of the repository&apos;s own. Each entry is an object with these keys:</p>
        </Prose>
        <KeyTable
          head={['Key', 'Value']}
          ariaLabel="Custom category keys"
          rows={[
            [
              <Code key="id">id</Code>,
              <>
                Required. <Code>custom:&lt;slug&gt;</Code> where the slug is lowercase letters, digits and dashes, unique in the file. The id is what{' '}
                <code className="code-chip">categories</code> and every reviewer&apos;s settings refer to, so it should not change once published.
              </>,
            ],
            [<Code key="title">title</Code>, <>Required. The name shown in the panel and the sidebar, up to 40 characters.</>],
            [
              <Code key="icon">icon</Code>,
              <>
                Optional. One of the Octicon names below; <Code>package</Code> when left out.
                <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Icon names">
                  {CATEGORY_ICON_NAMES.map((name) => (
                    <li key={name}>
                      <code className="code-chip">{name}</code>
                    </li>
                  ))}
                </ul>
              </>,
            ],
            [
              <Code key="patterns">patterns</Code>,
              <>
                Required. A list of pattern lines with the same syntax as <code className="code-chip">categoryPatterns</code>. Custom categories are matched before
                the built-in ones.
              </>,
            ],
            [
              <>
                <Code>noun</Code>, <Code>nounPlural</Code>
              </>,
              <>
                Optional. Short words for counts (&ldquo;2 fixtures&rdquo;); the lower-cased title when left out.
              </>,
            ],
          ]}
        />

        <Prose>
          <h2 id="reviewBots">
            <code>reviewBots</code>
          </h2>
          <p>
            A list of the review bots installed on the repository, by id. Geld can only tell a bot is available from what it has already done on a pull
            request, which is nothing on one that is waiting for its first review; a repository that names its bots here makes the panel&apos;s{' '}
            <strong>Request a review</strong> menu list them on every pull request, for every reviewer, with no sign-in. Only the ids below are accepted:
            Geld knows what to post, read and show for each of them, which a bare login would not tell it. The menu also offers a bot whose own config
            file is in the repository, and the rest of the registry behind &ldquo;Other bots&rdquo;.
          </p>
        </Prose>
        <KeyTable
          head={['Bot id', 'What Run posts']}
          ariaLabel="Review bot ids"
          rows={requestable.map((bot) => [
            <Code key={bot.id}>{bot.id}</Code>,
            <>
              <strong className="font-semibold text-foreground">{bot.title}</strong>: the comment <code className="code-chip">{bot.triggers[0]}</code>
              {bot.configFiles.length > 0 ? (
                <>
                  . Also offered when the repository holds{' '}
                  {bot.configFiles.map((path, index) => (
                    <span key={path}>
                      {index > 0 ? ' or ' : ''}
                      <code className="code-chip">{path}</code>
                    </span>
                  ))}
                  .
                </>
              ) : (
                '.'
              )}
            </>,
          ])}
        />

        <Prose>
          <h2 id="customBots">
            <code>customBots</code>
          </h2>
          <p>
            Review bots of your own that Geld does not know, such as a private or internal reviewer. Each one gets a pill in{' '}
            <strong>Review bots</strong> for every reviewer: <em>running</em> while its check runs, even before it posts anything, then what it found.
            They apply once a reviewer allows the repository&apos;s config, as the rest of the file does: a declared trigger folds a matching
            comment into the digest, a declared check speaks for the bot, and Request a review and Rerun post the trigger in the reviewer&apos;s
            name. An organisation&apos;s bots apply to all its repositories, and a repository&apos;s entry for the same login replaces its
            organisation&apos;s. The Geld Action reads them too.
          </p>
          <ExtraBotsDeprecation />
        </Prose>
        <KeyTable
          head={['Key', 'Value']}
          ariaLabel="Custom bot keys"
          rows={[
            [
              <Code key="login">login</Code>,
              <>
                Required. The bot&apos;s login as GitHub shows it, such as <code className="code-chip">my-reviewer[bot]</code>.
              </>,
            ],
            [<Code key="name">name</Code>, <>Optional. What to call it. The login without <code className="code-chip">[bot]</code> when left out.</>],
            [
              <Code key="checks">checks</Code>,
              <>
                Optional. The check that tracks its review, or a list of them. Names ignore case, <code className="code-chip">*</code> matches
                anything, and a GitHub Actions job matches by its job name too.
              </>,
            ],
            [
              <Code key="triggers">triggers</Code>,
              <>
                Optional. The comment that asks it to run, or a list of them. Request a review and Rerun post the first. Each must start with the
                bot&apos;s handle (<code className="code-chip">@my-reviewer</code>) or a <code className="code-chip">/command</code>, mention no one
                else and stay under 100 characters, since it is posted as the reviewer who runs it.
              </>,
            ],
            [
              <Code key="reactions">reactions</Code>,
              <>
                Optional. The reactions the bot puts on a comment that asks it to run, each one of GitHub&apos;s reactions or a list of them:{' '}
                <code className="code-chip">running</code> when it takes the request, <code className="code-chip">done</code> when the run is over
                (what it posted says how it went, and with nothing posted it found nothing) and <code className="code-chip">failed</code> when the run
                failed. Write a reaction as <code className="code-chip">+1</code>, <code className="code-chip">-1</code>,{' '}
                <code className="code-chip">laugh</code>, <code className="code-chip">hooray</code>, <code className="code-chip">confused</code>,{' '}
                <code className="code-chip">heart</code>, <code className="code-chip">rocket</code> or <code className="code-chip">eyes</code>, or as the
                emoji itself. With <code className="code-chip">running</code> named, a request the bot has not reacted to within three minutes is not
                taken as started.
              </>,
            ],
          ]}
        />

        <Prose>
          <h2 id="review">
            <code>review</code>
          </h2>
          <p>
            How the AI triage acts here. <code>resolveOnFix</code> is <code>true</code> or <code>false</code>: when a reviewer commits one of the
            triage&apos;s fixes with <strong>Apply</strong>, Geld resolves the threads the fix answers, unless the reviewer turned that off in their own
            settings or the repository says <code>false</code> here. A repository&apos;s word wins over its organisation&apos;s, and either can only
            keep threads open: neither makes a reviewer who turned it off resolve them.
          </p>
        </Prose>

        <Prose>
          <h2 id="rejected">What is rejected</h2>
          <p>
            Personal settings have no place in a repository&apos;s file and are reported as problems: <code>enabled</code>, <code>repoRules</code>,{' '}
            <code>hiddenAuthors</code>, layout and display switches, the keyboard shortcut, Enterprise hosts, the <code>repoConfigs</code> choice itself and
            the AI settings. A file with any problem is not applied at all; the popup lists the problems with their path in the file (
            <code>customCategories[1].icon</code>, <code>reviewBots[0]</code>, <code>line 3, column 9</code> for a YAML error) so they can be fixed in one
            pass. Keys Geld does not know are ignored on purpose.
          </p>

          <h2 id="applied">How it is applied</h2>
          <p>
            Hiding is Geld&apos;s whole point, which makes a repository config an attack surface: a <code>*.ts</code> pattern in a compromised repository
            would hide a backdoor from its reviewers. So the file is only applied when the reviewer allows it (the <strong>Repository configs</strong>{' '}
            setting: <em>always</em>, <em>ask once per repository</em>, the default, or <em>never</em>), files it hides are counted and listed exactly like
            the ones the reviewer&apos;s own patterns hide, and the popup names whose config is in use. Files are fetched through the reviewer&apos;s own
            GitHub session, so private repositories work with no extra permission, and cached for half an hour. Repositories that mark files{' '}
            <code>linguist-generated</code> in <code>.gitattributes</code> feed the Generated category the same way, with nothing to configure.
          </p>
          <p>
            Missing a key or a bot? <ExternalLink href={`${REPO_URL}/issues`}>Open an issue</ExternalLink>.
          </p>
        </Prose>
      </div>
    </>
  );
}
