import { readFileSync } from 'fs';
import { join } from 'path';
import {
  classifyReply,
  refineEmailPrompt,
  replyDraftPrompt,
  sequencePrompt,
} from './prompts';
import { reviewAnalystPrompt } from '../agents/review-explainer.service';
import { mappingPrompt } from '../leads/import/column-mapping';
import { playbookDraftPrompt } from '../playbooks/playbook-drafter';
import {
  icpAndCandidatesPrompt,
  researchPrompt,
  targetedCandidatesPrompt,
} from '../prospects/prompts';
import { challengerPrompt } from '../review/challenger-drafter';

/**
 * P01 safety net: every prompt, rendered with fixed inputs (including the optional-line
 * branches), is snapshotted. The snapshot was written from the code BEFORE the prompts moved
 * into /prompts, so a green run proves the move changed no wording, no schema, no tier, no cap.
 * If you change a prompt on purpose: bump its version in prompts/<id>.prompt.md, then update the
 * snapshot (npx jest prompt-snapshots -u) and say why in the changelog.
 */

const KB = {
  description: 'We build AI cold-email tools',
  audience: 'Agency owners',
  offer: 'Free AI automation audit',
  painPoints: 'Manual outreach eats the week',
  usps: 'Evidence-first research',
  competitors: 'Apollo, Instantly',
  testimonials: 'Cut reply time by 40%',
};

const OFFER = {
  description: 'AI outreach platform',
  offer: 'Free audit call',
  audience: 'US/UK agencies',
  painPoints: 'Slow lead research',
};

// Instruction-only agents are read from the Python source in this test until they move.
const PY = (rel: string) =>
  readFileSync(
    join(__dirname, '..', '..', '..', 'agents', 'expelly_agents', rel),
    'utf8',
  ).replace(/\r\n/g, '\n');
const pyConst = (rel: string, name: string): string => {
  const m = new RegExp(`${name} = """\\\\\\n([\\s\\S]*?)"""`).exec(PY(rel));
  if (!m) throw new Error(`no ${name} in ${rel}`);
  return m[1];
};

describe('prompt snapshots (no wording change from the move)', () => {
  it('classify-reply: full and minimal', () => {
    expect(
      classifyReply({
        replyBody: 'Sounds good {{kb}} {{#if x}}y{{/if}}\n\n\nthanks',
        subject: 'Re: quick idea',
        kb: KB,
      }),
    ).toMatchSnapshot();
    expect(classifyReply({ replyBody: 'No thanks' })).toMatchSnapshot();
  });

  it('sequence: full and minimal', () => {
    expect(
      sequencePrompt({
        goal: 'Book audits',
        audience: 'Agencies',
        offer: 'Free audit',
        tone: 'friendly',
        steps: 4,
        kb: KB,
      }),
    ).toMatchSnapshot();
    expect(sequencePrompt({ goal: 'Book audits' })).toMatchSnapshot();
  });

  it('reply-draft: full and minimal', () => {
    const thread = Array.from({ length: 10 }, (_, i) => ({
      direction: i % 2 ? 'outbound' : 'inbound',
      body: `turn ${i} ` + 'x'.repeat(i === 9 ? 5000 : 10),
    }));
    expect(
      replyDraftPrompt({
        subject: 'Re: audit',
        leadName: 'Asha',
        leadCompany: 'Acme',
        senderName: 'Aman',
        thread,
        instruction: 'Offer Tuesday',
        kb: KB,
      }),
    ).toMatchSnapshot();
    expect(
      replyDraftPrompt({
        subject: 'Hi',
        thread: [{ direction: 'inbound', body: 'ok' }],
      }),
    ).toMatchSnapshot();
  });

  it('refine-email: with and without KB', () => {
    const base = {
      subject: 'Quick idea',
      body: 'Hi {first_name}, hello.',
      instruction: 'shorter',
    };
    expect(refineEmailPrompt({ ...base, kb: KB })).toMatchSnapshot();
    expect(refineEmailPrompt(base)).toMatchSnapshot();
  });

  it('prospect-icp: with playbooks, and bare', () => {
    expect(
      icpAndCandidatesPrompt('Find agencies', OFFER, 30, [
        'Subject A won',
        'Agencies in Pune reply more',
      ]),
    ).toMatchSnapshot();
    expect(icpAndCandidatesPrompt('Find agencies', {}, 10)).toMatchSnapshot();
  });

  it('prospect-targeted: with and without playbooks', () => {
    expect(
      targetedCandidatesPrompt('Find agencies', OFFER, 'based in Pune', 20, [
        'Hint one',
      ]),
    ).toMatchSnapshot();
    expect(
      targetedCandidatesPrompt('Find agencies', {}, 'hiring', 5),
    ).toMatchSnapshot();
  });

  it('prospect-research', () => {
    expect(
      researchPrompt({
        goal: 'Find agencies',
        icpSummary: 'Small creative agencies',
        offer: OFFER,
        domain: 'acme.com',
        pages: [
          { url: 'https://acme.com/', text: 'Home text' },
          { url: 'https://acme.com/about', text: 'About text' },
        ],
      }),
    ).toMatchSnapshot();
  });

  it('map-columns', () => {
    expect(
      mappingPrompt(
        ['Email', 'Name', 'Org'],
        [
          ['a@acme.com', 'Asha Rao', 'Acme'],
          ['b@beta.io', 'Bo Li', 'Beta'],
        ],
      ),
    ).toMatchSnapshot();
  });

  it('challenger-subjects: full and minimal', () => {
    expect(
      challengerPrompt({
        orgId: 'o',
        baseSubject: 'Quick question',
        avoid: ['Quick question', 'Re: audit'],
        offerName: 'AI audit',
        offerDescription: 'A free call. ' + 'y'.repeat(600),
        playbooks: ['Hint one', 'Hint two'],
      }),
    ).toMatchSnapshot();
    expect(
      challengerPrompt({
        orgId: 'o',
        baseSubject: 'Quick question',
        avoid: [],
        offerName: null,
        offerDescription: null,
      }),
    ).toMatchSnapshot();
  });

  it('playbook-draft: audience and message', () => {
    const base = {
      offerId: 'o',
      segment: null,
      title: 'Subject B beat A',
      body: 'B got 5.0% vs 2.0%.',
      evidence: {} as never,
      validDays: 30,
    };
    expect(
      playbookDraftPrompt({ ...base, kind: 'audience' } as never),
    ).toMatchSnapshot();
    expect(
      playbookDraftPrompt({ ...base, kind: 'message' } as never),
    ).toMatchSnapshot();
  });

  it('review-analyst', () => {
    expect(
      reviewAnalystPrompt({ decision: 'inconclusive', findings: [] } as never),
    ).toMatchSnapshot();
  });

  it('instruction-only agents (copywriter, discover x3)', () => {
    expect({
      copywriter: pyConst('copywriter/agent.py', 'INSTRUCTION'),
      discoverPlanner: pyConst('discover/agent.py', 'PLANNER_INSTRUCTION'),
      discoverFinder: pyConst('discover/agent.py', 'FINDER_INSTRUCTION'),
      discoverVerifier: pyConst('discover/agent.py', 'VERIFIER_INSTRUCTION'),
    }).toMatchSnapshot();
  });
});
