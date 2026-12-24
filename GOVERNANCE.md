# Governance

Food Help maintains generic directory software. True Good Craft runs the Kingston and Brockville directories, and Jamie Whelan is the operator who approves their facts, merges and releases.

| Responsibility | Held by |
| --- | --- |
| Listing facts, merges, releases, outside changes | Operator |
| How work on Food Help is done and what is accepted | This repository |
| Whether recurring work is scheduled and authorized | True Good Craft's records in [Airtable](docs/integrations.md#airtable) |
| Version history, review and checks | GitHub |
| Independent observation of what is live | Lighthouse, or a person; never the worker alone |
| Doing assigned work | Any person or AI tool; none is relied on, and none can approve its own work |

Where outside records and this repository disagree about how Food Help works, this repository applies until the operator settles it. A draft order or requested authorization permits nothing. Automated maintenance can act only inside [its fixed rules](operations/scheduled-agent.md) while the operator's grant is current. It can never change those rules, clear a listing or approve its own exception. None is in force today. Each deployment operator owns local inclusion criteria, evidence review, publication decisions, correction handling, data rights, optional analytics policy and hosting approvals.

The root `AGENTS.md` defines platform boundaries. A narrower `deployments/<community>/AGENTS.md` may add local review and operational rules, but may not turn generated files into authority or introduce community-specific platform logic. A self-hosted configuration outside `deployments/` can carry the same narrower instruction file beside its `site.json`. Keep private research notes and credentials outside the public repository.

The authority order is explicit user/owner direction within the task, applicable repository instructions, authoritative site facts/configuration and schema/domain contracts. Generated reports demonstrate a build; they do not override reviewed source facts or authorize external actions.

Ordinary code fixes can follow normal maintainer review; for this repository's `main`, the operator is that maintainer. Publication of provider facts, licence changes, enabling collection, deployment/DNS/domain actions and public repository creation need the appropriate operator/owner approval. A passing check is necessary engineering evidence, not that approval.

Before a consequential change, hand off its exact scope, source/data difference, public and privacy effects, cache/update implications, test results, remaining limitations, artifact hash and proposed external action. Keep this in the relevant review or release record. Record lasting reasons in [decisions](docs/decisions.md); do not create a second copy of facts or a log of every task.

`main` contains shared software and independently selectable community folders. A community release identifies one exact commit and one target. Merging a shared change or adding a folder is not approval to publish all communities. Keep a per-community release/rollback record without storing account receipts or credentials in public source. The former `kingston` branch is gone from GitHub; its history is in `main` and two `kingston/` tags.

Contributors retain their rights under the applicable licences. Governance does not require a copyright assignment or imply that True Good Craft owns every contribution. Data grants, third-party notices and trademark rights remain separate; see [NOTICE](NOTICE.md).
