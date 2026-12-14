## Accrual Prediction Agent

Functional Specifications Document


## Document Control

| Section | Description |
| --- | --- |
| Project Name | Accrual Prediction Agent |
| Customer | KUOK Group (KSL Corporate Services Pte. Ltd.) |
| Vendor | Mark9 Pte Ltd |
| Document Type | Functional Specifications |
| Version | 0.2 |
| Prepared By | Shruti Dutta |
| Reviewed By | Giridharan Somaskandan |
| Date | 08/12/2026 |

## Revision History

| Version | Date | Author | Description of Changes |
| --- | --- | --- | --- |
| V0.1 | 20/10/2026 | Shruti Dutta | Initial draft based on the AI Accrual Prediction Agent presentation and prototype review with KUOK on 9/10/2026 and Use Case 3 of the Work Order dated 22/09/2026. |
| V0.2 | 08/12/2026 | Usha Rani | Updated using KUOK current-process documents, customer sample files, the 26 Nov 2026 walkthrough manual and the current CASPER prototype. Added five business scenarios, source-specific rules, accounting mappings and outstanding clarifications. |


## Scope

This Functional Specifications document covers the KUOK Group AI Accrual Prediction Agent and the five accrual / related accounting scenarios documented by KUOK:

- (1) Esker non-PO invoice accruals

- (2) PO term-contract accruals supported by Anacle

- (3) Non-PO utility accruals

- (4) Retention sum accruals for residential project POs with WBS

- (5) season parking advance-payment allocation and monthly recognition.

The specification is based on KUOK’s current-process description and supporting sample files, the CASPER Accruals Management prototype. It defines source data, candidate identification, amount determination, accounting treatment, Finance review, SAP posting, reversal / reclassification, reconciliation and audit requirements. The reference manual contains illustrative Esker data and assumes no live SAP or Esker connection. Items marked [TBC] remain subject to KUOK confirmation.

## Purpose

The purpose of this document is to translate KUOK’s current accrual and related period-end accounting practices into functional specifications for the AI Accrual Prediction Agent and CASPER Finance Workspace, for solution validation, design, configuration/development, testing and UAT.

## Objective

- Automate and standardize the five documented accrual / related accounting scenarios while retaining Finance approval and exception handling.

- Reduce manual extraction, cross-checking, spreadsheet preparation, journal upload and reversal / reclassification tracking.

- Improve accuracy by applying scenario-specific source evidence, period eligibility, GL mappings, contract rates, invoice status and historical postings.

- Keep Finance in control through review of exceptions, adjustments, budget constraints, account assignments and posting approvals.

- Automate the relevant accounting lifecycle, including next-period reversals, conditional reversal when invoices are posted, retention clearance at project end and monthly release of season parking advances.

- Reconcile accrual estimates to subsequent AP invoices, GRNs, credit notes and other customer evidence where available.

- Provide traceability from source report / invoice / PO / contract / WBS / parking transaction through prediction, Finance decision, SAP posting and subsequent reversal or reclassification.


## Background

KUOK Finance currently performs several distinct period-end processes. These include identifying Esker invoices received in one month but approved or posted in the next; identifying PO term contracts with no current-month GRN and obtaining monthly contract values from Anacle; estimating utility accruals using SAP GL line items, prior posted KR invoices and Esker approval workflow values; accruing retention sums on residential PO invoices with WBS; and allocating season parking receipts between current-period income and advance season parking. The processes rely on SAP reports, Esker, Anacle, Weilong summaries and Excel upload / working files.

The CASPER Finance Workspace prototype groups the processes into Esker Invoice Accruals, Term Contract Accruals, Non-PO Utility Accruals, Retention Sum Accruals and Season Parking. The solution shall apply the scenario-specific rules in this document rather than treating all records as one generic invoice-accrual rule.


## Current Process

- Finance / GL users obtain the relevant source data from SAP reports (including FAGLL03H), Esker invoice and approval information, Anacle contract details, project payment / retention documents and Weilong season parking summaries.

- Users identify accrual or deferral candidates using scenario-specific checks: invoice approval / posting status and service period; PO / item text, contract period and current-month GRN; utility expense GL, item text, prior KR invoice and Esker workflow; retention percentage and WBS / project; or parking transaction, start and end dates.

- Users determine amounts using the relevant Esker invoice / approval amount, Anacle monthly contract breakdown or PO amount divided by contract months, previous-month utility invoice or Esker approval amount, retention sum shown on the progress claim / invoice, or season parking amount before tax allocated by coverage month.

- Users prepare the GL upload template and supporting allocation in Excel, validate GL / cost object / period values and use SAP transaction ZFIU6010 for mass journal upload.

- Users post the journal entries in SAP. The customer process references ZFIU6010 for GL upload, FB08 for reversal and F.81 for mass reversal.

- Users retain SAP document references and monitor subsequent events: invoice posting for Esker / utilities, GRN posting for term contracts, project completion for retention, and monthly reclassification for season parking advances.

- Users reverse or reclassify in a later period according to the scenario rule; reversal is not unconditional where the underlying invoice or GRN has not yet been posted.

- Users reconcile accruals against actual invoices, GRNs / credit notes, project retention evidence and the remaining deferred season parking balance.

- Key challenges: information is distributed across SAP, Esker, Anacle, project documentation and Weilong / Excel files; monthly amounts and timing differ by scenario; cost object and budget checks can prevent posting; and reversal / reclassification depends on subsequent source events.


## To-Be Process

- The agent acquires and consolidates scenario-specific data from SAP and the relevant customer source files / systems, including Esker, Anacle, project / WBS evidence and season parking summaries.

- The agent applies the relevant scenario rule to identify eligible accruals, exclusions, deferrals and records requiring Finance confirmation.

- The agent calculates or recommends amounts using the applicable source evidence, monthly contract values, utility history / workflow values, retention calculation or parking coverage allocation.

- The agent explains the period test, source evidence, GL and cost-object mapping, amount calculation, duplicate / posting checks and any outstanding exception.

- Finance reviews the worklist, confirms service periods / contract details / budget / cost-centre allocations where required, and accepts, adjusts or rejects recommendations.

- The approved journal or reclassification is prepared for SAP posting using the agreed integration or GL upload mechanism; the current customer process uses ZFIU6010.

- The agent monitors subsequent events and initiates the approved reversal, mass reversal, project-end clearance or monthly advance-to-income reclassification as applicable.

- The agent reconciles against the actual invoice, GRN / credit note, subsequent SAP posting or parking coverage schedule and retains variances for Finance review.

- Finance focuses on exceptions, material values, incomplete evidence, budget / account assignment issues and scenario-specific judgement rather than repeating all manual data preparation.


## Process Flow

The diagram is based on the To-Be process presented to KUOK on 9 October 2026 and is reproduced in this document for functional specification and discussion purposes.

Identify > Predict » Recommend Explain » Review Post > Reverse » Recon


## System Entities

| System / Entity | Role in the Process |
| --- | --- |
| SAP S/4HANA | Source of PO, GRN, AP invoice, GL line items, document / posting status, GL accounts, cost centres, WBS, project budget and prior accrual / reversal history. Target system for approved journals, reversals and reclassifications. |
| Esker | Source of non-PO invoice records, invoice receipt / approval workflow status, invoice amount and supporting invoice details. Customer noted Esker report sample to be provided [TBC]. |
| Anacle | Source of term-contract details and monthly amount breakdowns where the contract amount varies by year or month and is not held in SAP. |
| AI Accrual Prediction Agent / CASPER | Acquires source data, applies scenario rules, identifies accrual / deferral candidates, calculates proposed amounts, explains evidence, supports Finance review, prepares postings and monitors subsequent accounting events. |
| Finance / GL User | Reviews recommendations, confirms exceptions and allocations, approves journals, monitors posting / reversal and reconciles results. |
| Project / WBS / Business Team | Provides progress claim, payment certificate, retention evidence, project budget confirmation and project-end status where required. |
| Weilong / Season Parking Source | Provides season parking collection summary with transaction date, start date, end date, category and amount before tax. |
| Supplier / AP Invoice | Provides the actual invoice used to determine whether an accrual is required and to trigger or support reversal / reconciliation. |


## Functional Specifications

The following functional specifications are derived from KUOK’s documented current processes, customer- provided sample files, the CASPER prototype and the 26 November 2026 walkthrough manual. The five scenarios have distinct eligibility, amount, accounting and subsequent-event rules. The illustrative Esker sample data is not treated as production master data.

FS IDs are used to provide traceability between the business process and the functional specification.

*Module 1 – Transaction Analysis and Accrual Candidate Identification*

| FS ID | Functional Specification |
| --- | --- |
| FS-01 | The AI Accrual Prediction Agent shall analyse the relevant SAP financial and procurement transactions at period-end to identify the transactions where an expense has been incurred but the invoice has not been received (accrual candidates). |
| FS-02 | The agent shall consider the PO and PO line items, supplier, material/service, PO value, GR status, service/delivery information where available, IR status, historical invoices, GL account, cost centre/accounting assignment, posting history and previous accruals. |
| FS-03 | The agent shall consolidate this information so that Finance does not need to retrieve and cross-check the transactions manually during the month-end close. |
| FS-04 | The application shall provide an Accrual Candidates view listing each candidate with its candidate ID, supplier, period, predicted amount, confidence and status. |
| FS-05 | The application shall provide a Finance Dashboard showing the number of accrual candidates, the total recommended accrual, the number of recommendations pending Finance review and the number of exceptions. |
| FS-06 | The scope of the analysis (company codes, PO types, accrual periods and candidate selection rules) shall be configurable [TBC]. |
| FS-07 | The source of the service completion information, where it is not available in SAP, shall be confirmed with KUOK [TBC]. |
| FS-08 | For Esker non-PO invoice accruals, the agent shall identify invoices received in the closing month but not approved / posted in SAP by the close, and propose accrual in the month to which the expense relates. An invoice received in September but approved / posted in October is the customer-provided example of a September accrual with October reversal. |
| FS-09 | The agent shall check Esker invoice status and SAP AP posting status before recommending an accrual. It shall exclude invoices already posted in SAP and prevent duplicate accruals against an existing invoice reference or accrual document. |
| FS-10 | The agent shall support invoice categories identified by KUOK, including insurance and maintenance, and retain invoice reference, supplier, description, receipt date, approval status, posting status, expense period and amount as evidence. |


## Module 2 – AI Accrual Prediction

| FS ID | Functional Specification |
| --- | --- |
| FS-11 | For each accrual candidate, the agent shall evaluate the transaction context and recommend one of the following outcomes: Accrual Recommended, Accrual Not Required or Finance Review Required. |
| FS-12 | The prediction shall consider the PO and commitment status, GR / service completion information, invoice status, historical supplier invoicing patterns, previous-period accrual behaviour, recurring expense patterns, the timing of historical invoices, the current accounting period and the available transactional evidence. |
|   | FS-13 Where the available evidence is not sufficient to recommend or reject an accrual, the agent shall recommend Finance Review Required. |
| FS-14 | For PO term-contract accruals, the agent shall identify in-scope PO items (including the customer example PO 5810005038, item 10) using PO item description / material text and contract period, including service categories such as cleaning, maintenance and security services. |
| FS-15 | The agent shall check whether a GRN has been posted for the relevant month. Where no GRN exists for the month, the item shall be considered for accrual; where the relevant GRN is posted, the related accrual shall be eligible for reversal in the subsequent period, subject to Finance-approved timing rules. |
| FS-16 | The agent shall obtain the applicable monthly contract amount from Anacle. It shall support variable monthly / annual contract values and, only where the agreed contract is level across the period, calculate the monthly amount as PO contract amount divided by the number of contract months. |
| FS-17 | The agent shall retain the possibility that a GRN for a service month is posted in a later month, for example where a credit note is awaited. A later GRN shall be matched to the original service month and the accrual / reversal status shall be updated without creating a duplicate expense. |

## Module 3 – Accrual Amount Prediction and Accounting Proposal

| FS ID | Functional Specification |
| --- | --- |
|   | FS-18 Where an accrual is recommended, the agent shall determine the proposed accrual amount from the actual PO / GR information, the service completion information, the historical invoice patterns or other agreed business rules. |
| FS-19 | The recommended amount shall take into account the expense incurred to date and the invoices already received. For example, a PO value of SGD 120,000 over 12 months with 6 months incurred gives an expected expense of SGD 60,000; with SGD 50,000 already invoiced, the recommended accrual is SGD 10,000. |
| FS-20 | The agent shall propose the accounting information required for posting: accrual amount, accrual GL, expense GL, cost centre, internal order / other account assignment where applicable, posting date, reference, assignment and reversal date / period. |


| FS ID | Functional Specification |
| --- | --- |
| FS-21 | The AI Prediction Workbench shall show the predicted amount, the historical expense, the invoice status and the Recommended Journal Entry for the selected candidate. |
| FS-22 | The business rules used to determine the accrual amount for each scenario shall be confirmed with KUOK [TBC]. |
| FS-23 | For utility accruals, the agent shall analyse SAP GL line items extracted using FAGLL03H for the customer-provided utility expense GLs: 63200100 (Water), 63200110 (Electricity) and 63200120 (NEWater). |
| FS-24 | The agent shall use the previous month / last posted supplier invoice in SAP (document type KR) and its line-item description, expense type and service period as the baseline estimate when the current-period AP invoice is not yet posted. |
|   | FS-25 Where the current invoice is not posted in SAP but is in Esker approval workflow, the agent shall use the amount available in the Esker approval workflow as the proposed accrual amount. Where it is not yet in the Esker workflow, the previous-month posted invoice amount shall be used as the customer-stated fallback, subject to Finance review. |
| FS-26 | The agent shall propose the utility journal with debit to the relevant expense GL and credit to the common accrual GL 31104100, retaining the invoice / source reference and cost object. Customer-provided mapping: Water 63200100; Electricity 63200110; NEWater 63200120. Cost-centre allocation percentages remain [TBC] where not supplied. |
| FS-27 | The utility accrual shall be posted with the closing month-end date. The agent shall monitor whether the corresponding AP invoice is posted; the customer process states that the accrual is reversed when the AP invoice for the prior month is posted, and is not reversed while that invoice remains unposted. Exact trigger / period handling shall be confirmed [TBC]. |

## Module 4 – Explanation and Confidence

| FS ID | Functional Specification |
| --- | --- |
| FS-28 | For each recommendation, the agent shall provide the reasoning and the supporting evidence in the AI Recommendation & Explanation section. For example: service completed in the period, invoice not received, the supplier historically invoices approximately 10 days after month-end and the contract value. |
| FS-29 | The Evidence & Controls section shall show the checks performed by the agent, including that the SAP PO / service / GR context is reviewed, the invoice receipt is checked, the previous supplier invoices are compared, the historical accruals are considered and the reversal is proposed for the following period. |
| FS-30 | The agent shall assign a confidence level (High, Medium or Low) to each recommendation. |
| FS-31 | The recommendations shall be handled based on the confidence level: High Confidence is eligible for straight-through processing based on approved rules, Medium Confidence requires Finance review before posting, and Low Confidence / Exception requires Finance intervention. |


| FS ID | Functional Specification |
| --- | --- |
| FS-32 | The confidence and materiality thresholds shall be confirmed with KUOK [TBC]. |
| FS-33 | For each recommendation, the agent shall show the source system and source record used: Esker invoice / workflow, SAP PO / GRN / KR invoice / GL line item, Anacle contract record, progress claim / payment certificate, WBS / budget evidence or season parking transaction summary, as applicable. |
| FS-34 | The agent shall display the period eligibility test, amount basis, mapping rule, source date, posting status and any missing evidence in the explanation panel. It shall distinguish source facts from calculated estimates and Finance overrides. |

## Module 5 – Finance Review

| FS ID | Functional Specification |
| --- | --- |
| FS-35 | Finance users shall review the recommendations through an exception-oriented worklist (Finance Review). |
| FS-36 | Finance users shall be able to accept the recommendation, adjust the accrual amount, change the accounting information, reject the recommendation or request additional information. |
| FS-37 | The Finance decision and any comments shall be captured against the accrual candidate. |
| FS-38 | Only the approved accruals shall be available for posting to SAP. |
| FS-39 | For the approved high-confidence scenarios, straight-through processing may be considered based on KUOK’s Finance governance requirements [TBC]. |
| FS-40 | Finance shall be able to confirm or correct Esker service period / invoice eligibility; Anacle contract period and monthly amount; utility estimate and cost-centre allocation; retention percentage / project budget; and season parking coverage allocation. |
|   | FS-41 Where a required confirmation is missing, the recommendation shall remain in Finance Review Required status and shall not be posted until the required approval / evidence is recorded. |

## Module 6 – Accrual Journal Entry Posting in SAP

| FS ID | Functional Specification |
| --- | --- |
| FS-42 | Once the accrual is approved, the solution shall prepare the required journal entry and initiate the posting into SAP S/4HANA through the agreed posting mechanism [mechanism TBC]. |
| FS-43 | The agent-prepared journal entry shall replace the manual preparation of the Excel upload template. |
| FS-44 | The SAP Posting view shall show the posting queue with the candidate, approved amount, status, SAP document number and the posting action. The posting action shall be available only for the approved candidates. |


| FS ID | Functional Specification |
| --- | --- |
| FS-45 | The SAP accounting document number returned by the posting shall be stored against the accrual candidate. |
|   | FS-46 Where the posting fails, the failure shall be displayed against the candidate and routed to Finance for review. |
| FS-47 | The GL upload output shall support the customer’s ZFIU6010 template structure, including company code, document / posting dates, fiscal year / period, document type, currency, reference, header text, GL account, amount, cost centre, profit centre, WBS / order where applicable, assignment and line-item text. The final field mapping and interface method shall be validated with KUOK. |
| FS-48 | The agent shall validate that each proposed journal balances (total debit equals total credit), required template fields are populated, posting period is open, and the GL / cost object combination is valid before upload / posting. |
| FS-49 | The agent shall support SAP document type SA where confirmed by the sample customer postings, and shall not hard-code the illustrative sample company code CA01 or sample document numbers as production configuration. |

## Module 7 – Reversal Management

| FS ID | Functional Specification |
| --- | --- |
| FS-50 | The agent shall maintain the relationship between the accrual transaction and the resulting SAP accounting document. |
| FS-51 | The appropriate reversal date or accounting period shall be determined at the time of posting, with the reversal proposed for the following period. |
| FS-52 | The Reversal Center shall show the posted accruals with the candidate, accrual document, reversal period, status and the reversal action. |
| FS-53 | In the following period, the agent shall identify the accruals due for reversal and initiate the reversal according to the approved business rules. |
| FS-54 | Exceptions such as already-reversed documents, manual adjustments or posting-period issues shall be routed to Finance for review. |
| FS-55 | For Esker and utility accruals, the agent shall monitor the related AP invoice posting and apply the customer-approved reversal rule; it shall retain the original accrual document reference and the invoice reference that caused the reversal. |
| FS-56 | For term-contract accruals, the agent shall monitor the matching service-month GRN / credit note and identify accruals eligible for reversal in the next period. The agent shall support delayed GRN posting and avoid reversing solely because a calendar month has elapsed. |
| FS-57 | For retention sum accruals, the agent shall retain each half-year / period accrual against the relevant project, PO and WBS and support reversal / clearance of all outstanding retention accrual documents at project end, subject to Finance confirmation. |
| FS-58 | For season parking, the agent shall allocate advance collections to the Advance Season |


| FS ID | Functional Specification |
| --- | --- |
|   | Carpark GL and generate a monthly reclassification to the Carpark Season Park GL for each covered month. This is a deferral / income-recognition process, not an accrual reversal. |

## Module 8 – Monitoring, Reconciliation and Prediction Feedback

| FS ID | Functional Specification |
| --- | --- |
| FS-59 | The agent shall monitor the lifecycle of each accrual after posting and identify situations such as an accrual posting failure, a reversal failure, the expected invoice subsequently received, an actual invoice that differs materially from the accrued amount, an accrual that remains outstanding, a duplicate accrual, a manual adjustment and an accrual GL that requires reconciliation. |
|   | FS-60 When the actual supplier invoice is received, the Reconciliation view shall compare the predicted accrual with the actual invoice and show the predicted amount, actual invoice, variance amount, variance percentage and status (for example, Within 3% or Awaiting Invoice) [variance tolerance TBC]. |
|   | FS-61 Where the actual invoice is not yet received, the candidate shall be shown as awaiting invoice. |
|   | FS-62 Where the difference between the predicted and the actual amount is material, the agent shall route the item to Finance for review [materiality threshold TBC]. |
| FS-63 | The prediction-versus-actual outcome shall be retained as feedback for measuring the prediction accuracy and identifying future improvements. The mechanism for using the feedback in future recommendations shall be confirmed with KUOK [TBC]. |
| FS-64 | The reconciliation view shall distinguish accrual reversal from advance-payment reclassification and shall show original document, subsequent document, period, amount, remaining balance and source evidence. |
| FS-65 | For retention sum, the agent shall track the retention amount against the underlying progress claim / invoice and project budget. If the WBS / project budget prevents posting, the agent shall route the item to Finance for budget approval / adjustment rather than retrying automatically. |

## Notification Requirements

For the review and exception activities of the AI Accrual Prediction Agent:

- 1. Finance users shall be notified when accrual recommendations are pending their review.

- 2. Finance users shall be notified of exceptions, including posting failures, reversal failures and material differences between the predicted and the actual amounts.

- 3. The notification shall include a link to the relevant accrual candidate in the application.


- 4. The notification channel (for example, email or the SAP BTP inbox) shall be confirmed with KUOK [TBC].

*Module 9 – Human-in-the-Loop, Assistant and Audit*

| FS ID | Functional Specification |
| --- | --- |
| FS-66 | The agent shall automatically identify the accrual candidates and generate the recommendations, while human review shall apply according to the confidence level, the materiality thresholds and the KUOK Finance policies. |
| FS-67 | Human intervention shall remain for scenarios involving low-confidence predictions, material accrual amounts, unusual or non-recurring expenses, missing transaction information, ambiguous service completion, significant deviation from historical patterns, GL / account assignment exceptions, a material difference between the predicted and actual amounts, manual adjustments and other policy-defined exceptions. |
| FS-68 | Finance shall retain the ability to accept, modify or reject any AI recommendation. |
| FS-69 | The Embedded Accrual Assistant shall support Finance users with queries on the accrual candidates and recommendations [scope TBC]. |
| FS-70 | The Monitoring & Audit view shall capture the AI predictions, supporting evidence, confidence levels, Finance decisions, postings, reversals and subsequent adjustments. |
| FS-71 | The agent shall support the customer-provided retention calculation: retention is 10% of work done, subject to the 5% limit of retention / maximum retention cap as evidenced in the payment certificate. The applicable contractual percentage and cap shall be read from the approved source document and confirmed for each project [TBC]. |
| FS-72 | For season parking, the agent shall use transaction date, start date, end date, category and amount before tax to determine the coverage period and expense / advance allocation. Category shall be carried into the generated item text. |
| FS-73 | The agent shall retain the customer-provided season parking GL mapping: 53002110 – CARPARK SEASON PARK; 31005120 – ADV - SEASON CARPARK. Where the transaction date falls within the coverage date range, the amount shall be posted to the current-period Carpark Season Park GL; remaining future coverage shall be posted to Advance Season Carpark and reclassified monthly. |
| FS-74 | The agent shall support retention sum accruals for residential PO invoices with WBS, including the customer-stated 90% payment / 10% retention pattern and the half-year January–June accrual posted in July based on invoices / payment claims. The agent shall flag budget exceeded conditions and require approved SAP Project System budget adjustment before posting. |
| FS-75 | The agent shall maintain an audit trail of source file name, source row / invoice / PO / WBS reference, rule version, calculated amount, GL mapping, Finance confirmation, SAP document and reversal / reclassification documents. |


## Business Scenario Specifications

The following scenario rules reflect the customer-provided current-process description and supporting records. They are intended to be configured as separate process variants in CASPER. Where the prototype uses sample values or the customer source marks information as pending, the item is identified accordingly.

## Scenario 1 – Esker Non-PO Invoice Accruals

| Specification Area | Functional Requirement |
| --- | --- |
| Purpose / scope | Accrue non-PO invoices received in the closing month but not yet approved / posted in SAP by month-end. Customer examples include insurance and maintenance. |
| Source data | Esker invoice report / approval workflow; SAP AP invoice posting status; invoice reference, supplier, invoice receipt date, amount, description and expense period. The current-process note says Sharon Ong will provide a sample Esker report [TBC]. |
| Eligibility and decision | Check which invoices are not yet approved / posted. If received in September but approved / posted in October, accrue in September and reverse in October. Exclude invoices already posted in SAP and duplicates. |
| Amount and accounting | Use the invoice amount / approved amount available in Esker, with expense GL and accrual GL mapping confirmed by KUOK. Prepare the GL upload data for ZFIU6010. Specific Esker GL mappings are [TBC]. |
| Subsequent event | When the invoice is posted in SAP via Esker, reverse the related accrual using FB08 or the approved mass reversal process. Retain the link between invoice and accrual document. |
| Prototype / reference alignment | The 26 Nov walkthrough manual illustrates 8 Esker invoices for company code CA01 / November 2026, with 5 initially recommended (SGD 85,000), 2 excluded (SGD 33,000) and 1 requiring review (SGD 4,500). Finance confirmation adds the DHL item, resulting in 6 invoices / SGD 89,500 for the illustrative journal. These values and document numbers are reference-only, not production configuration. |


## Scenario 2 – Term Contract Accruals (Anacle)

| Specification Area | Functional Requirement |
| --- | --- |
| Purpose / scope | Accrue monthly term-contract services where no GRN has been posted for the relevant service month. Example PO 5810005038, item 10. |
| Source data | SAP PO header / item, PO item description or material text, contract start / end dates, monthly GRN history and Anacle contract details / monthly amount breakdown. Example item text describes outsourced security services from 1 June 2025 to 31 December 2027 (30 months). |
| Eligibility and decision | Identify relevant service categories such as cleaning, maintenance and security. Check whether a GRN exists for the current month. If no GRN exists, propose an accrual for the service month. If GRN exists, do not create a duplicate accrual and assess the related accrual for next-period reversal. |
| Amount and accounting | Use Anacle monthly amount breakdown where monthly / annual values vary. Where contract value is level across the full contract period, calculate PO contract amount divided by contract months. Customer sample rates: Jun–Dec 2025 SGD 55,468 per month; Jan–Dec 2026 SGD 58,114 per month; Jan–Dec 2027 SGD 60,760 per month. Accrual common GL shown in customer process: 31100000 – Accrual Purchases. |
| Subsequent event / exception | A service-month GRN may be posted in a later month while awaiting a credit note. Match the later GRN to the original service month and reverse the corresponding accrual in the next period in accordance with Finance-approved timing. Amount breakdown is held in Anacle, not SAP. |
| Prototype / reference alignment | CASPER prototype includes a sample term-contract row for PO 5810005038 / 10 and a monthly amount of SGD 58,114, with a separate cleaning-contract row where GRN is already posted. Treat these as illustrative process records pending live source validation. |


## Scenario 3 – Non-PO Utility Accruals

| Specification Area | Functional Requirement |
| --- | --- |
| Purpose / scope | Estimate and post month-end accruals for Water, Electricity and NEWater utility expenses where the relevant AP invoice has not yet been posted. |
| Source data | SAP GL line item report FAGLL03H; SAP document type KR for last posted invoice; invoice line-item description / expense type / service period; Esker approval workflow where available. Customer workbooks include EA11 and EA22 utility history. |
| Eligibility and amount hierarchy | Use the previous month / last posted SAP invoice (KR) as the baseline estimate. If the current invoice is not posted in SAP but is in Esker approval workflow, use the Esker approval amount. If it is not yet in Esker workflow, use the previous-month posted invoice amount as the fallback. Finance review is required where service period or amount evidence is ambiguous. |
| GL mapping | Water: expense GL 63200100; Electricity: 63200110; NEWater: 63200120. Common accrual GL: 31104100. Cost centre allocation percentage is incomplete in the customer process file and remains [TBC]. |
| Posting and reversal | Post the accrual dated the last day of the closing month (Dr relevant expense GL / Cr 31104100) using the GL upload template / ZFIU6010. The customer process states that if the prior-month AP invoice is posted, reverse the accrual; if it is not posted, do not reverse. Reverse using FB08; F.81 is also listed for mass reversal. Exact invoice-to-accrual matching and period trigger require KUOK confirmation [TBC]. |
| Prototype / sample alignment | Customer sample workbooks contain historical postings for company codes EA11 and EA22, including KR invoice rows, SA accrual rows and AB reversal rows. Use the actual source company code and period from each record; do not assume CA01 from the Esker sample. |


## Scenario 4 – Retention Sum Accruals (Residential PO / WBS)

| Specification Area | Functional Requirement |
| --- | --- |
| Purpose / scope | Accrue retention withheld from residential main- contractor PO invoices / progress claims where the PO is assigned to a WBS. Customer example: Woh Hup main contract / Promenade Peak. |
| Source data | PO and WBS; supplier invoice / interim payment certificate / progress claim; work-done value, retention deduction, prior payments / withheld amounts, project budget and existing SAP accrual documents. Customer-provided Certificate 17 (June 2026 work done) shows retention sum of SGD 7,036,651.54, calculated at 10% of work done subject to 5% limit of retention / maximum SGD 16,129,550. |
| Eligibility and calculation | The current-process description states that 90% is paid and 10% is retained on the PO invoice. Accrue the retention amount based on invoice / payment claim evidence. The customer process states that January– June retention is accrued in July, and that all outstanding retention accrual documents for all years are reversed / cleared at project end. The exact calculation base, cap and periodic schedule must follow the approved contract and Finance policy [TBC]. |
| Posting and budget control | Post Dr Retention Sum / relevant expense or project account and Cr Accrual, using the customer GL mapping 31012100 – RETENTN SUM (TRADE) for the retention liability where applicable. The customer email documents a temporary SAP Project System budget increase from SGD 354,824,000 to SGD 361,860,652 to enable posting the June 2026 retention accrual of SGD 7,036,652; it states this PS budget adjustment did not change the approved project budget or PDE. The agent must detect budget exceeded and route for approval; it must not increase budget automatically. |
| Subsequent event | At project end, identify all outstanding retention accrual documents for the project / WBS across years and prepare reversal / clearance subject to Finance approval. Preserve links to progress claims, SAP document numbers and project closure evidence. |
| Open evidence | Customer process notes that Chien Ling will provide a screenshot [TBC]. Validate the project-specific WBS, budget availability, retention GL and exact journal sign before production. |


## Scenario 5 – Season Parking Advance Payment / Monthly Recognition

| Specification Area | Functional Requirement |
| --- | --- |
| Purpose / scope | Allocate season parking collections to current-period parking income and advance season parking for future coverage months. This is a deferral / income recognition process, not a conventional expense accrual. |
| Source data | Monthly season parking summary from Weilong and related Excel / SAP files. Use transaction date to identify the transaction month; start date and end date to identify coverage; category for item text; and amount before tax for the accounting amount. |
| Allocation rule | If transaction date falls within the Start Date / End Date range, post to Carpark Season Park. Allocate the remaining future coverage months to Advance Season Carpark. The prototype illustrates a SGD 900 collection with SGD 300 current-period recognition and SGD 600 deferred; this is illustrative only. |
| GL mapping and posting | 53002110 – CARPARK SEASON PARK; 31005120 – ADV - SEASON CARPARK. Prepare GL upload template and post the current-period amount. For each subsequent month, reclassify the applicable amount from Advance Season Carpark to Carpark Season Park using the GL upload template. Repeat until the coverage period is fully recognised. |
| Controls and reconciliation | Validate transaction date, coverage dates, amount before tax, category, duplicate transaction reference, month allocation and remaining deferred balance. The agent shall show initial advance, amount released, remaining advance, next recognition month and subsequent SAP document history. |
| Prototype / sample alignment | Customer-provided sample files include September 2026 source and reclassification files for October, November and December 2026. Use the source file’s company code / transaction rows and do not infer a single fixed monthly amount. |


## Cross-Scenario SAP Posting and Reversal Controls

| Control Area | Requirement |
| --- | --- |
| Posting transaction | Invoice Accruals posts approved journals to SAP S/4HANA through the configured SOAP journal-entry service and stores the returned accounting document number. The GL CSV export remains available for reconciliation. The exact ZFIU6010 mapping and broader automation boundary remain to be confirmed with KUOK. |
| Reversal transactions | FB08 is identified for individual reversal and F.81 for reverse accrual / mass reversal. The exact use by scenario, document type and timing must be agreed with KUOK. |
| Journal structure | The posting file includes document header and line- item fields such as company code, document date, posting date, fiscal year / period, document type, currency, reference, header text, GL, amount, cost centre, profit centre, WBS / order, assignment and line-item text. |
| Validation | Validate required fields, source-to-SAP duplicate references, open posting period, GL and cost object validity, budget availability, debit / credit balance and posting response. Store SAP document number and error details. |
| Reversal distinction | Do not apply a blanket next-month reversal rule. Esker / utility reversal depends on AP invoice posting; term-contract reversal depends on matching GRN / credit-note timing; retention is cleared at project end; season parking uses monthly advance-to-income reclassification. |


## Open Clarifications / Customer Confirmations

| Topic | Open item |
| --- | --- |
| Esker source report | Sample Esker report and final source fields / export layout to be provided by Sharon Ong. Confirm invoice categories and production company codes. |
| Term contracts / Anacle | Confirm technical access / extract method, PO selection criteria, contract monthly amount structure, GRN-to-service-month matching and reversal trigger where GRN is delayed. |
| Utilities | Confirm cost-centre allocation percentages (customer file shows EA11RTCMCM with allocation “to be collected”), exact expense-to-accrual GL mapping by entity, and invoice-to-accrual reversal trigger. |
| Retention sum | Confirm project-specific retention percentage / cap, WBS and GL mapping, half-year posting calendar, budget approval workflow and project-end clearance criteria. |
| Season parking | Confirm final source report layout, transaction reference key, tax treatment, coverage-month allocation for partial months and reclassification posting schedule. |
| Common controls | Confirm production company codes, currencies, posting interface, authorisation roles, confidence / materiality thresholds, notification channel, duplicate logic and audit retention period. |


## Acceptance Criteria

|   | AC ID Acceptance Criteria |
| --- | --- |
|   | AC-01 The agent identifies the accrual candidates from the SAP PO, GR, IR, invoice and history information, where the expense has been incurred and the invoice has not been received. |
|   | AC-02 Each candidate is given a recommendation of Accrual Recommended, Accrual Not Required or Finance Review Required, together with the predicted amount. |
|   | AC-03 The recommendation includes the proposed accounting information: accrual GL, expense GL, cost centre, posting date, reference, assignment and reversal period. |
|   | AC-04 The explanation, supporting evidence and confidence level are shown for each recommendation (for example, ACC-001: service completed in September, invoice not received, supplier invoices approximately 10 days after month-end, predicted SGD 10,000 against a historical expense of SGD 9,850). |
|   | AC-05 The recommendations are routed based on the confidence level: High is eligible for straight- through processing based on approved rules, Medium requires Finance review, and Low requires Finance intervention. |
|   | AC-06 Finance can accept, adjust, reject or request additional information for a recommendation, and the decision is captured. |
|   | AC-07 Only the approved accruals are posted to SAP, the SAP document number is stored against the candidate, and the Excel upload template is no longer required. |
|   | AC-08 The reversal date or period is determined at posting, and the accruals due for reversal are identified and reversed in the following period (for example, ACC-001, document 1900900002, reversal period Oct 2026). |
|   | AC-09 Posting and reversal exceptions are routed to Finance for review. |
|   | AC-10 The actual invoice is compared with the predicted accrual and the variance amount and percentage are shown (for example, predicted SGD 10,000 and actual SGD 9,800 gives a variance of SGD 200 or 2.0%). |
|   | AC-11 Candidates awaiting an invoice are shown as awaiting invoice, and material differences are routed to Finance. |
|   | AC-12 The Finance Dashboard shows the number of accrual candidates, the total recommended accrual, the items pending Finance review and the exceptions. |
|   | AC-13 The AI predictions, evidence, confidence levels, Finance decisions, postings, reversals and adjustments are captured in the audit trail. |
|   | AC-14 The end-to-end accrual lifecycle executes successfully from candidate identification to reconciliation. |
|   | AC-15 Esker invoices received in the closing month but not approved / posted in SAP are identified for |


|   | AC ID Acceptance Criteria |
| --- | --- |
|   | accrual in the correct expense period; already-posted invoices and duplicate references are excluded. |
|   | AC-16 PO term-contract candidates are identified using PO item / contract period and current-month GRN status; monthly amount is obtained from Anacle or calculated using the agreed level- contract rule. |
|   | AC-17 Utility accruals use the configured utility GL accounts, prior posted KR invoice and Esker approval amount hierarchy, with common accrual GL 31104100 and cost object evidence. |
|   | AC-18 Retention sum recommendations use approved progress claim / invoice evidence, WBS and contractual retention rules; budget-exceeded items are routed for Finance / Project System approval. |
|   | AC-19 Season parking collections are split between current-period GL 53002110 and advance GL 31005120 using transaction and coverage dates, with monthly reclassification and remaining- balance tracking. |
|   | AC-20 The agent distinguishes invoice-triggered reversals, GRN-triggered reversals, project-end retention clearance and monthly advance-payment reclassification. |
|   | AC-21 The ZFIU6010 upload / agreed posting mechanism validates required fields, GL / cost objects, posting period, budget and debit-credit balance, and stores the returned SAP document number. |
|   | AC-22 The audit trail links each source record to the recommendation, Finance decision, journal posting and subsequent reversal / reclassification. |


## Sign Off

The undersigned confirm that the functional specifications for the AI Accrual Prediction Agent and the five scenario variants have been reviewed, including the customer-provided process rules and the open clarifications recorded in this document.

| Name | Role | Signature | Date |
| --- | --- | --- | --- |
| Sharon | KUOK Finance Representative |   |   |
