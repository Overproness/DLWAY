# Licensing questions

DLWAY uses a fair-code model similar to n8n's: the source is public, non-commercial use is free, and businesses buy a licence. The legal text is in [LICENSE.md](../LICENSE.md) (the DLWAY Community License) and [ee/LICENSE.md](../ee/LICENSE.md) (the DLWAY Enterprise License). This page explains them in plain words; where the two differ, the licence text wins.

## Who can use DLWAY for free?

Anyone using it for a non-commercial purpose: students, teachers, researchers, hobbyists, and non-commercial organisations such as charities, schools, universities, public research bodies and government institutions. They may use, copy, change and share it.

## What counts as commercial use?

Any use by or for a for-profit business, including internal use by its staff, and offering DLWAY or a changed version of it as part of a paid or commercial product or service. Commercial use needs a commercial licence: write to info@dlway.org.

## Can I fork DLWAY?

Yes, for non-commercial purposes. If you share your fork, or let others use it over a network, you must keep its complete source code public under the same licence, keep the licence and notices in it, say that it is changed, and not call it DLWAY. A copy you change only for yourself and do not share does not have to be published.

## What is in `ee/`?

Enterprise features. Their code is visible, and you may change it to develop and test, but using it in production needs a DLWAY Enterprise Agreement. Files named `*.ee.*` elsewhere in the repository are covered the same way. There is no enterprise code yet.

## Why not MIT or Apache-2.0?

MIT and Apache-2.0 let anyone use the code for any purpose, including commercially, and that permission cannot be taken back for copies already received. Code released under either of them could therefore not require businesses to buy a licence or require forks to stay public. The DLWAY Community License gives non-commercial users the same practical freedoms those licences give (use, copy, change, share), and adds the two conditions DLWAY wants: no commercial use without a licence, and shared forks stay public.

DLWAY's dependencies keep their own licences, almost all of them permissive (MIT, Apache-2.0, ISC, BSD). Those licences allow them to be used in a product under DLWAY's terms; their notices are listed in [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md).

## Is DLWAY open source?

Not by the Open Source Initiative's definition, which does not allow limits on commercial use. "Source-available" or "fair-code" is the accurate description. The source being public is what matters for trust: anyone can read the code the Studio runs and check what it sends (see the privacy policy's "How to check this yourself").

## Contributing

Contributions are welcome under the [Contributor License Agreement](../CLA.md). It lets DLWAY offer your contribution under all three licences while you keep its copyright.
