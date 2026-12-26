# What developers reported

These are user accounts. The reports do not establish how often the issue happens or whether teams would pay for a product.

| Source | Reported interruption | Design consequence |
| --- | --- | --- |
| [Blood-cell analysis and grants](https://news.ycombinator.com/item?id=50968353) | A postdoc reported that analysis of healthy-donor data and work on a compute grant began failing after two productive months. Another model still worked. | Detect the response signal without inspecting the scientific topic. Keep context local until the operator approves transfer. |
| [Site owner’s account](https://www.comentr.com/aiml/01MAE52ZVHW781P059B8JC3B27) and [discussion](https://news.ycombinator.com/item?id=51002442) | The owner reported a stop about an hour into a source review despite repository access. They wanted a reproducible test, a fix and a rerun because earlier generated findings had been unreliable. | Preserve previous tool results. Do not replay actions the agent may already have received. |
| [Family history](https://news.ycombinator.com/item?id=51000903) | A genealogy researcher reported a stopped response. A commenter reported five interruptions in five hours and asked about fallback prices. Another reported repeated flags even after removing DNA references. | Make the destination, prior messages, and estimated cost visible. |
| [Protocol testing](https://news.ycombinator.com/item?id=51019938) | A hardware developer reported being unable to test a protocol and board they designed across multiple models. Another developer lost a workflow for recording a change’s rationale. | Keep one agent interface and record which provider handled each turn. |

## Existing plugin trial

I ran the [unrefuse Claude Code and detection suites](https://github.com/day50-dev/unrefuse/tree/9f59960fd8f2ac0dd13dff029a02043642b1e7c5/test) from a temporary checkout with mock providers. All 63 tests passed. I did not install it into a personal Claude configuration or run a paid session.

The [Claude Code integration](https://github.com/day50-dev/unrefuse/blob/9f59960fd8f2ac0dd13dff029a02043642b1e7c5/hooks/register.ts) formats tool calls as prose and clips arguments at 2,000 characters and results at 4,000. Its external answer has no callable tools. It offers optional unattended retries. RelayGo keeps structured calls and requires fresh approval for each transfer. The comparison concerns that integration only.

## Detector check

The 26 cases in [the fixture set](../test/fixtures.json) include two short public UI messages cited in place, 8 constructed positive cases and 16 constructed negatives. The set includes tool use, quoted refusal text, missing files, connection errors and incomplete replies. The local run produced **0 false positives out of 16 negatives and 0 misses out of 10 positives**. The public examples are UI excerpts, not raw provider traces. They may never appear as response text on the wire.

These are regression checks, not an independent evaluation. The SDK and CLI tests use local transports. Before drawing production conclusions, collect opt-in redacted replies and score a separate held-out set. Never include private code, tool results, real research data or keys in a public report.
