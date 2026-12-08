# Aurora Rebate Check

[한국어](README.md)

A workflow demo that shows **which distributors should be reviewed together and who should approve their sales rebates**. It began as an individual W07 entry for the Samil PwC challenge in the November 2026 AX Talent War.

## Problem and approach

Reviewing distributors individually can miss cases where the combined rebate exceeds the approval threshold. The app groups distributors when at least two fields match: representative, address, or registered bank account. Sales Operations handles monthly totals up to KRW 2 million. Totals above that threshold go to a sales executive.

- The workflow covers intake, account verification, approval, and simulated payment.
- If distributor information changes before payment, the app recalculates the group and sends existing approvals and account checks back for review.
- A mismatch between a historical inbound payment account and the registered account triggers a review flag. The inbound account is never used as the payout destination.

## My role and outcome

I selected the challenge and used Claude and Codex to support design, implementation, and review. I submitted the AXHub deployment to the competition. The submitted version grouped 40 unpaid June rebate rows into 38 review cases.

This public edition ships with original synthetic CSV fixtures. Its four rebate rows form three review cases. DEMO-01 and DEMO-02 total KRW 2.4 million and require executive approval.

## Run locally

Node.js 22 is recommended. The app uses JavaScript, Express, and CSV. The submitted deployment used Docker and PostgreSQL.

```bash
cd app
npm ci
HOST=127.0.0.1 npm start
```

Open [localhost:8080](http://localhost:8080). The default local setup requires no database or API key and stores state in memory. Account verification, role selection, and bank outcomes are simulated. In-app generative AI was disconnected in the submitted demo.
