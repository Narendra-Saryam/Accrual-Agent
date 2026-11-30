



# AI Accrual Prediction Agent – AI-Assisted Month-End Accruals 

Functional Specifications Document 

www.m9-solutions.com    |    Page 1 



## Document Control 

|Section|Description|
|---|---|
|Project Name|AI Accrual Prediction Agent – AI-Assisted Month-<br>End Accrual Processing|
|Customer|KUOK Group (KSL Corporate Services Pte. Ltd.)|
|Vendor|Mark9 Pte Ltd|
|Document Type|Functional Specifications|
|Version|0.1|
|Prepared By|Shruti Dutta|
|Reviewed By|Giridharan Somaskandan|
|Date|20/10/2026|



## Revision History 

|Version|Date|Author|Description of Changes|
|---|---|---|---|
|V0.1|20/10/2026|Shruti Dutta|Initial draft based on the AI Accrual<br>Prediction Agent presentation and<br>prototype demonstration to KUOK on|
||||9/10/2026 and Use Case 3 of the Work<br>Order dated 22/09/2026.|



www.m9-solutions.com    |    Page 2 



|Contents|
|---|
|Document Control ............................................................................................................................................................. 2|
|Revision History ................................................................................................................................................................ 2|
|Scope .................................................................................................................................................................................. 4|
|Purpose ............................................................................................................................................................................... 4|
|Objective ............................................................................................................................................................................ 4|
|Background ........................................................................................................................................................................ 4|
|Current Process ................................................................................................................................................................. 5|
|To-Be Process .................................................................................................................................................................... 6|
|Process Flow ...................................................................................................................................................................... 7|
|System Entities .................................................................................................................................................................. 8|
|Functional Specifications .................................................................................................................................................. 9|
|Module 1 – Transaction Analysis and Accrual Candidate Identification ................................................................... 9|
|Module 2 – AI Accrual Prediction ................................................................................................................................ 9|
|Module 3 – Accrual Amount Prediction and Accounting Proposal ......................................................................... 10|
|Module 4 – Explanation and Confidence ................................................................................................................... 10|
|Module 5 – Finance Review ........................................................................................................................................ 11|
|Module 6 – Accrual Journal Entry Posting in SAP .................................................................................................... 11|
|Module 7 – Reversal Management ............................................................................................................................. 11|
|Module 8 – Monitoring, Reconciliation and Prediction Feedback ........................................................................... 12|
|Module 9 – Human-in-the-Loop, Assistant and Audit .............................................................................................. 13|
|Acceptance Criteria ......................................................................................................................................................... 14|
|Sign Off ............................................................................................................................................................................ 15|



www.m9-solutions.com    |    Page 3 



## Scope 

This Functional Specifications document covers the KUOK Group AI Accrual Prediction Agent, delivered as Use Case 3 of the KUOK Agentic AI Use Cases Work Order dated 22 September 2026. 

The specification follows the AS-IS and TO-BE processes and the AI Accrual Prediction Agent prototype presented to KUOK on 9 October 2026, together with the Work Order. It covers accrual candidate identification, AI accrual prediction and amount recommendation, explanation and confidence, Finance review, posting in SAP, reversal management, reconciliation with prediction feedback, and audit. Items marked [TBC] are business rules or integration details pending confirmation from KUOK. 

## Purpose 

The purpose of this document is to translate the KUOK business requirement for AI-assisted month-end accruals into clear functional specifications that can be used for solution validation, design, configuration/development, testing and UAT. 

## Objective 

- Transform manual month-end accrual processing into an AI-assisted, exception-driven Finance process. 

- Reduce manual effort by removing the SAP extraction, Excel preparation and repetitive posting currently performed at every period-end. 

- Improve accrual accuracy by predicting missing expenses with supporting evidence, confidence and explanations. 

- Keep Finance in control by allowing users to review exceptions, approve postings and monitor reversals. 

- Automate the accrual lifecycle across posting, next-period reversal and reconciliation. 

- Compare the predicted accrual with the actual invoice to provide prediction feedback. 

- Provide a complete audit trail of the predictions, evidence, Finance decisions, postings and reversals. 

## Background 

KUOK Group Finance currently performs month-end accrual processing through manual SAP data retrieval, accrual identification, amount determination, Excel template preparation, journal posting, subsequent reversal and reconciliation. The complete cycle depends heavily on manual analysis and Finance judgement and is repeated in every accounting close. The current process does not predict likely accrual requirements from historical patterns. 

As part of the KUOK SAP BAIP Agentic AI initiative, Mark9 will introduce the AI Accrual Prediction Agent within KUOK’s common Agentic AI Platform, integrated with SAP. The guiding principle is: predict what should be accrued, explain the recommendation, automate the accounting lifecycle and keep Finance in control. 

www.m9-solutions.com    |    Page 4 



## Current Process 

- Finance users extract the SAP data at month-end to retrieve the potential accrual transactions. 

- Users manually identify the transactions that require accrual, for example POs where the goods or services have been received or incurred but the invoice has not been received or posted. 

- Users calculate or validate the accrual amount from the available PO, GR, service, invoice and other information. 

- Users prepare the accrual information in an Excel upload template and validate it manually. 

- Users post the accrual journal entries into SAP. 

- Users retrieve and maintain the posted document numbers for reference, because the accruals must be reversed in the following period. 

- In the following period, users manually identify the relevant prior-period documents and execute individual or mass reversals. 

- Users reconcile the accruals. 

- Key challenges: the process is repetitive at every close, has no predictive capability, carries the risk of incorrect amounts or GL accounts, and uses inconsistent reversal approaches. 

www.m9-solutions.com    |    Page 5 



## To-Be Process 

- The AI Accrual Prediction Agent analyses the SAP transactions, including PO, GR, IR, invoices and history. 

- The agent identifies the accrual candidates, being the transactions where the expense has been incurred and the invoice is missing. 

- The agent predicts the accrual amount and recommends the accounting. 

- The agent explains each recommendation with the supporting evidence and a confidence level. 

- Finance reviews the recommendations through an exception-oriented worklist and accepts, adjusts or rejects them. 

- The approved journal entry is posted in SAP. 

- The agent schedules the next-period reversal and reverses the accrual in the following period. 

- The agent reconciles by comparing the actual invoice with the prediction, and the variance is used as prediction feedback. 

- Finance focuses on the material, uncertain and exceptional recommendations rather than preparing every accrual manually. 

www.m9-solutions.com    |    Page 6 



<!-- Start of picture text -->
Mark?<br><!-- End of picture text -->

## Process Flow 

The diagram is based on the To-Be process presented to KUOK on 9 October 2026 and is reproduced in this document for functional specification and discussion purposes. 



<!-- Start of picture text -->
To-Be- Al Accrual Prediction 9<br>1 Analyse 2 Identify 3 Predict Amount 4 Explain<br>Transactions Candidates<br>historyPO, GR, IR, invoices and missingExpense incurred, invoice Recommendaccounting amount and Evidence and confidence<br>5 Finance Review 6 Post in SAP 7 Reverse 8 Reconcile<br>Accept, adjust or reject Approved journal entry Schedule next-period Compare actual invoice and<br>R<br>Identify > Predict > Recommend » Explain + Review > Post Reverse > Reconcile<br><!-- End of picture text -->

www.m9-solutions.com    |    Page 7 



## System Entities 

|System / Entity|Role in the Process|
|---|---|
|SAP S/4HANA|Source of the PO, GR, IR, invoice, GL account, cost<br>centre, posting history and previous accrual<br>information analysed by the agent. The system in<br>which the approved accrual journal entry is posted<br>and reversed.|
|AI Accrual Prediction Agent (Agentic AI)|Identifies the accrual candidates, predicts the accrual<br>and amount, explains the recommendation with<br>evidence and confidence, prepares the journal entry,<br>schedules the reversal and compares the prediction<br>with the actual invoice.|
|Finance User|Reviews the recommendations, accepts, adjusts or<br>rejects them, approves the postings and monitors the<br>exceptions, reversals and reconciliation.|
|Embedded Accrual Assistant|Assistant embedded in the application to support<br>Finance users with the accrual candidates and<br>recommendations [scope TBC].|
|Business Department / Requestor|Provides the service completion information where<br>it is not available in SAP [TBC].|
|Supplier|Issues the actual invoice, which is subsequently<br>compared with the predicted accrual.|



www.m9-solutions.com    |    Page 8 



## Functional Specifications 

The following functional specifications are derived from the KUOK business requirement for AI-assisted monthend accruals, the AS-IS and TO-BE processes and the AI Accrual Prediction Agent prototype presented to KUOK, and the Work Order. 

FS IDs are used to provide traceability between the business process and the functional specification. 

Module 1 – Transaction Analysis and Accrual Candidate Identification 

|FS ID|Functional Specification|
|---|---|
|FS-01|The AI Accrual Prediction Agent shall analyse the relevant SAP financial and procurement<br>transactions at period-end to identify the transactions where an expense has been incurred<br>but the invoice has not been received (accrual candidates).|
|FS-02|The agent shall consider the PO and PO line items, supplier, material/service, PO value, GR<br>status, service/delivery information where available, IR status, historical invoices, GL<br>account, cost centre/accounting assignment, posting history and previous accruals.|
|FS-03|The agent shall consolidate this information so that Finance does not need to retrieve and<br>cross-check the transactions manually during the month-end close.|
|FS-04|The application shall provide an Accrual Candidates view listing each candidate with its<br>candidate ID, supplier, period, predicted amount, confidence and status.|
|FS-05|The application shall provide a Finance Dashboard showing the number of accrual<br>candidates, the total recommended accrual, the number of recommendations pending<br>Finance review and the number of exceptions.|
|FS-06|The scope of the analysis (company codes, PO types, accrual periods and candidate selection<br>rules) shall be configurable [TBC].|
|FS-07|The source of the service completion information, where it is not available in SAP, shall be<br>confirmed with KUOK [TBC].|



Module 2 – AI Accrual Prediction 

|FS ID|Functional Specification|
|---|---|
|FS-08|For each accrual candidate, the agent shall evaluate the transaction context and recommend<br>one of the following outcomes: Accrual Recommended, Accrual Not Required or Finance<br>Review Required.|
|FS-09|The prediction shall consider the PO and commitment status, GR / service completion<br>information, invoice status, historical supplier invoicing patterns, previous-period accrual<br>behaviour, recurring expense patterns, the timing of historical invoices, the current<br>accounting period and the available transactional evidence.|



www.m9-solutions.com    |    Page 9 



|FS ID|Functional Specification|
|---|---|
|FS-10|Where the available evidence is not sufficient to recommend or reject an accrual, the agent|
||shall recommend Finance Review Required.|



### Module 3 – Accrual Amount Prediction and Accounting Proposal 

|FS ID|Functional Specification|
|---|---|
|FS-11|Where an accrual is recommended, the agent shall determine the proposed accrual amount<br>from the actual PO / GR information, the service completion information, the historical<br>invoice patterns or other agreed business rules.|
|FS-12|The recommended amount shall take into account the expense incurred to date and the<br>invoices already received. For example, a PO value of SGD 120,000 over 12 months with 6<br>months incurred gives an expected expense of SGD 60,000; with SGD 50,000 already<br>invoiced, the recommended accrual is SGD 10,000.|
|FS-13|The agent shall propose the accounting information required for posting: accrual amount,<br>accrual GL, expense GL, cost centre, internal order / other account assignment where<br>applicable, posting date, reference, assignment and reversal date / period.|
|FS-14|The AI Prediction Workbench shall show the predicted amount, the historical expense, the<br>invoice status and the Recommended Journal Entry for the selected candidate.|
|FS-15|The business rules used to determine the accrual amount for each scenario shall be<br>confirmed with KUOK [TBC].|



Module 4 – Explanation and Confidence 

|FS ID|Functional Specification|
|---|---|
|FS-16|For each recommendation, the agent shall provide the reasoning and the supporting<br>evidence in the AI Recommendation & Explanation section. For example: service<br>completed in the period, invoice not received, the supplier historically invoices<br>approximately 10 days after month-end and the contract value.|
|FS-17|The Evidence & Controls section shall show the checks performed by the agent, including<br>that the SAP PO / service / GR context is reviewed, the invoice receipt is checked, the<br>previous supplier invoices are compared, the historical accruals are considered and the<br>reversal is proposed for the following period.|
|FS-18|The agent shall assign a confidence level (High, Medium or Low) to each recommendation.|
|FS-19|The recommendations shall be handled based on the confidence level: High Confidence is<br>eligible for straight-through processing based on approved rules, Medium Confidence<br>requires Finance review before posting, and Low Confidence / Exception requires Finance<br>intervention.|
|FS-20|The confidence and materiality thresholds shall be confirmed with KUOK [TBC].|



www.m9-solutions.com    |    Page 10 



### Module 5 – Finance Review 

|FS ID|Functional Specification|
|---|---|
|FS-21|Finance users shall review the recommendations through an exception-oriented worklist<br>(Finance Review).|
|FS-22|Finance users shall be able to accept the recommendation, adjust the accrual amount,<br>change the accounting information, reject the recommendation or request additional<br>information.|
|FS-23|The Finance decision and any comments shall be captured against the accrual candidate.|
|FS-24|Only the approved accruals shall be available for posting to SAP.|
|FS-25|For the approved high-confidence scenarios, straight-through processing may be considered<br>based on KUOK’s Finance governance requirements [TBC].|



Module 6 – Accrual Journal Entry Posting in SAP 

|FS ID|Functional Specification|
|---|---|
|FS-26|Once the accrual is approved, the solution shall prepare the required journal entry and<br>initiate the posting into SAP S/4HANA through the agreed posting mechanism [mechanism<br>TBC].|
|FS-27|The agent-prepared journal entry shall replace the manual preparation of the Excel upload<br>template.|
|FS-28|The SAP Posting view shall show the posting queue with the candidate, approved amount,<br>status, SAP document number and the posting action. The posting action shall be available<br>only for the approved candidates.|
|FS-29|The SAP accounting document number returned by the posting shall be stored against the<br>accrual candidate.|
|FS-30|Where the posting fails, the failure shall be displayed against the candidate and routed to<br>Finance for review.|



Module 7 – Reversal Management 

|FS ID|Functional Specification|
|---|---|
|FS-31|The agent shall maintain the relationship between the accrual transaction and the resulting<br>SAP accounting document.|
|FS-32|The appropriate reversal date or accounting period shall be determined at the time of<br>posting, with the reversal proposed for the following period.|
|FS-33|The Reversal Center shall show the posted accruals with the candidate, accrual document,<br>reversal period, status and the reversal action.|



www.m9-solutions.com    |    Page 11 



|FS ID|Functional Specification|
|---|---|
|FS-34|In the following period, the agent shall identify the accruals due for reversal and initiate the|
||reversal according to the approved business rules.|
|FS-35|Exceptions such as already-reversed documents, manual adjustments or posting-period<br>issues shall be routed to Finance for review.|



### Module 8 – Monitoring, Reconciliation and Prediction Feedback 

|FS ID|Functional Specification|
|---|---|
|FS-36|The agent shall monitor the lifecycle of each accrual after posting and identify situations<br>such as an accrual posting failure, a reversal failure, the expected invoice subsequently<br>received, an actual invoice that differs materially from the accrued amount, an accrual that<br>remains outstanding, a duplicate accrual, a manual adjustment and an accrual GL that<br>requires reconciliation.|
|FS-37|When the actual supplier invoice is received, the Reconciliation view shall compare the<br>predicted accrual with the actual invoice and show the predicted amount, actual invoice,<br>variance amount, variance percentage and status (for example, Within 3% or Awaiting<br>Invoice) [variance tolerance TBC].|
|FS-38|Where the actual invoice is not yet received, the candidate shall be shown as awaiting<br>invoice.|
|FS-39|Where the difference between the predicted and the actual amount is material, the agent<br>shall route the item to Finance for review [materiality threshold TBC].|
|FS-40|The prediction-versus-actual outcome shall be retained as feedback for measuring the<br>prediction accuracy and identifying future improvements. The mechanism for using the<br>feedback in future recommendations shall be confirmed with KUOK [TBC].|



#### Notification Requirements 

For the review and exception activities of the AI Accrual Prediction Agent: 

1. Finance users shall be notified when accrual recommendations are pending their review. 

2. Finance users shall be notified of exceptions, including posting failures, reversal failures and material differences between the predicted and the actual amounts. 

3. The notification shall include a link to the relevant accrual candidate in the application. 

4. The notification channel (for example, email or the SAP BTP inbox) shall be confirmed with KUOK [TBC]. 

www.m9-solutions.com    |    Page 12 



Module 9 – Human-in-the-Loop, Assistant and Audit 

|FS ID|Functional Specification|
|---|---|
|FS-41|The agent shall automatically identify the accrual candidates and generate the<br>recommendations, while human review shall apply according to the confidence level, the<br>materiality thresholds and the KUOK Finance policies.|
|FS-42|Human intervention shall remain for scenarios involving low-confidence predictions,<br>material accrual amounts, unusual or non-recurring expenses, missing transaction<br>information, ambiguous service completion, significant deviation from historical patterns,<br>GL / account assignment exceptions, a material difference between the predicted and actual<br>amounts, manual adjustments and other policy-defined exceptions.|
|FS-43|Finance shall retain the ability to accept, modify or reject any AI recommendation.|
|FS-44|The Embedded Accrual Assistant shall support Finance users with queries on the accrual<br>candidates and recommendations [scope TBC].|
|FS-45|The Monitoring & Audit view shall capture the AI predictions, supporting evidence,<br>confidence levels, Finance decisions, postings, reversals and subsequent adjustments.|



www.m9-solutions.com    |    Page 13 



## Acceptance Criteria 

|AC ID|Acceptance Criteria|
|---|---|
|AC-01|The agent identifies the accrual candidates from the SAP PO, GR, IR, invoice and history<br>information, where the expense has been incurred and the invoice has not been received.|
|AC-02|Each candidate is given a recommendation of Accrual Recommended, Accrual Not Required or<br>Finance Review Required, together with the predicted amount.|
|AC-03|The recommendation includes the proposed accounting information: accrual GL, expense GL,<br>cost centre, posting date, reference, assignment and reversal period.|
|AC-04|The explanation, supporting evidence and confidence level are shown for each recommendation<br>(for example, ACC-001: service completed in September, invoice not received, supplier invoices<br>approximately 10 days after month-end, predicted SGD 10,000 against a historical expense of<br>SGD 9,850).|
|AC-05|The recommendations are routed based on the confidence level: High is eligible for straight-<br>through processing based on approved rules, Medium requires Finance review, and Low requires<br>Finance intervention.|
|AC-06|Finance can accept, adjust, reject or request additional information for a recommendation, and<br>the decision is captured.|
|AC-07|Only the approved accruals are posted to SAP, the SAP document number is stored against the<br>candidate, and the Excel upload template is no longer required.|
|AC-08|The reversal date or period is determined at posting, and the accruals due for reversal are<br>identified and reversed in the following period (for example, ACC-001, document 1900900002,<br>reversal period Oct 2026).|
|AC-09|Posting and reversal exceptions are routed to Finance for review.|
|AC-10|The actual invoice is compared with the predicted accrual and the variance amount and<br>percentage are shown (for example, predicted SGD 10,000 and actual SGD 9,800 gives a variance<br>of SGD 200 or 2.0%).|
|AC-11|Candidates awaiting an invoice are shown as awaiting invoice, and material differences are<br>routed to Finance.|
|AC-12|The Finance Dashboard shows the number of accrual candidates, the total recommended<br>accrual, the items pending Finance review and the exceptions.|
|AC-13|The AI predictions, evidence, confidence levels, Finance decisions, postings, reversals and<br>adjustments are captured in the audit trail.|
|AC-14|The end-to-end accrual lifecycle executes successfully from candidate identification to<br>reconciliation.|



www.m9-solutions.com    |    Page 14 



## Sign Off 

The undersigned confirm that the functional specifications for the AI Accrual Prediction Agent have been reviewed and agreed based on the KUOK business requirements and the clarification decisions recorded in this document. 

|Name|Role|Signature|Date|
|---|---|---|---|
|[Name]|KUOK Finance<br>Representative|||
|[Name]|KUOK IT / Project<br>Representative|||



www.m9-solutions.com    |    Page 15 

