const axios = require('axios');
const crypto = require('crypto');
const TaskSubmission = require('../models/TaskSubmission');
const Task = require('../models/Task');
const User = require('../models/User');
const Notification = require('../models/Notification');
const ProductContext = require('../models/ProductContext');
const { emitTaskCompletedEvent, emitTaskFailedEvent } = require('./taskExecutionBridge');

const PARIKSHAK_URL = process.env.PARIKSHAK_URL || 'https://parikshak.blackholeinfiverse.com/parikshak/review';
const PARIKSHAK_TOKEN = process.env.PARIKSHAK_TOKEN || '';
const PARIKSHAK_API_KEY = process.env.PARIKSHAK_API_KEY || process.env.NIYANTRAN_API_KEY || 'bhiv_live_niyantran_prod_key_77a9c2b4e8';
const PARIKSHAK_TIMEOUT_MS = parseInt(process.env.PARIKSHAK_TIMEOUT_MS || '180000', 10); // 3 minutes timeout

function resolveParikshakBaseUrl() {
    const configured = process.env.PARIKSHAK_URL || PARIKSHAK_URL;
    return configured
        .replace(/\/api\/v1\/parikshak\/review\/?$/i, '')
        .replace(/\/parikshak\/review\/?$/i, '')
        .replace(/\/api\/v1\/?$/i, '')
        .replace(/\/$/, '');
}

function resolveParikshakReviewUrl() {
    const configured = process.env.PARIKSHAK_URL || PARIKSHAK_URL;
    if (/\/parikshak\/review\/?$/i.test(configured)) {
        return configured.replace(/\/$/, '');
    }
    return `${configured.replace(/\/$/, '')}/parikshak/review`;
}

async function fetchActiveProductContext({ productId, user, employeeId, tenantId }) {
    try {
        if (!ProductContext || typeof ProductContext.findOne !== 'function') {
            return {};
        }
        const mongoose = require('mongoose');
        const isMocked = Boolean(ProductContext.findOne.mock);
        if (!isMocked && mongoose.connection?.readyState !== 1) {
            return {};
        }
        const identityFilters = [];
        const empId = employeeId || user?.canonicalEmployeeId || user?.employeeId;
        if (empId) identityFilters.push({ employeeId: empId });
        if (user?._id && mongoose.Types.ObjectId.isValid(String(user._id))) {
            identityFilters.push({ user: user._id });
        }

        const baseQuery = {
            productId: (productId || 'BHIV').toUpperCase(),
            isDeleted: { $ne: true },
            status: { $in: ['ACTIVE', 'APPROVED'] }
        };
        if (tenantId) {
            baseQuery.tenantId = tenantId;
        }
        if (identityFilters.length > 0) {
            const personalCtx = await ProductContext.findOne({ ...baseQuery, $or: identityFilters })
                .sort({ updatedAt: -1 })
                .lean();
            if (personalCtx?.content) {
                return {
                    individual_context: personalCtx.content,
                    context_version: personalCtx.version || 'v1.0',
                    context_id: personalCtx.contextId
                };
            }
        }
        const productCtx = await ProductContext.findOne(baseQuery).sort({ updatedAt: -1 }).lean();
        if (productCtx?.content) {
            return {
                individual_context: productCtx.content,
                context_version: productCtx.version || 'v1.0',
                context_id: productCtx.contextId
            };
        }
    } catch (ctxErr) {
        console.warn('[PARIKSHAK] Non-fatal error resolving ProductContext:', ctxErr.message);
    }
    return {};
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function buildDocumentPayloadFields(submission) {
    const githubLink = (submission?.githubLink || '').trim();
    const docUrl = (submission?.documentLink || '').trim();
    const docText = submission?.documentText || '';
    const hasRepo = Boolean(githubLink);
    const hasDoc = Boolean(docUrl || docText);
    const submissionMode = submission?.submissionMode || (
        hasRepo && hasDoc ? 'hybrid' : (hasRepo ? 'repo' : (hasDoc ? 'document' : 'notes'))
    );
    return {
        submission_mode: submissionMode,
        document_url: docUrl,
        document_name: submission?.documentName || '',
        document_file_type: submission?.fileType || '',
        document_text: docText,
        submission_evidence: docUrl,
    };
}

const CANONICAL_TASK_GRAPH_TITLES = {
    "T-GOV-001": "Phase 1: Foundation Setup",
    "T-GOV-002": "Phase 2: Governance Gate Integration",
    "T-COR-001": "Phase 3: Core Convergence Architecture",
    "T-COR-002": "Phase 4: Ecosystem Event Bus Certification",
    "T-SYS-001": "Phase 5: Cross-System Production Hardening",
    "T-GOV-F01": "Remediate Incomplete & Harden Architecture",
    "T-GOV-F02": "Remediate Incorrect Logic & Rule Violations",
    "T-COR-F01": "Remediate Core Interface Boundary Violations",
    "T-SYS-F00": "Remediate System Integration Failures"
};

const ACTIVE_NEXT_TASK_STATUSES = ["Pending", "In Progress", "Submitted for Review", "Completed", "Closed"];
const NON_UNIQUE_TASK_ID_SENTINELS = new Set(["", "T-OUT-OF-SYLLABUS", "T-UNKNOWN"]);

function isUniqueCanonicalTaskId(taskId) {
    const clean = typeof taskId === 'string' ? taskId.trim().toUpperCase() : '';
    return Boolean(clean) && !NON_UNIQUE_TASK_ID_SENTINELS.has(clean);
}

function buildNextTaskDedupQuery({ assigneeId, nextTaskId, nextTaskTitle }) {
    const titleClause = {
        title: nextTaskTitle,
        status: { $in: ACTIVE_NEXT_TASK_STATUSES }
    };
    const clauses = isUniqueCanonicalTaskId(nextTaskId)
        ? [{ task_id: nextTaskId.trim() }, titleClause]
        : [titleClause];
    return {
        assignee: assigneeId,
        $or: clauses
    };
}

function resolvePersistedNextTaskId(rawTaskId) {
    if (isUniqueCanonicalTaskId(rawTaskId)) {
        return rawTaskId.trim();
    }
    return `T-DYN-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function resolveDeterministicNextTaskTitle(rawNext, taskTitle, nextTaskObj) {
    const rawNextStr = (typeof rawNext === 'string' ? rawNext.trim() : '') || (nextTaskObj?.task_id || '').trim();
    const packetTitle = typeof nextTaskObj?.title === 'string' ? nextTaskObj.title.trim() : '';

    // 1. Always use the actual title returned by Parikshak/AI model unless it is blank or a bare task ID
    if (packetTitle && !/^T-[A-Z]{3}-[A-Z]?\d+$/i.test(packetTitle)) {
        return packetTitle;
    }

    // 2. Non-ID descriptive string passed directly as next_task from Parikshak
    if (rawNextStr && !/^T-[A-Z]{3}-[A-Z]?\d+$/i.test(rawNextStr) && !rawNextStr.toLowerCase().startsWith("task-next")) {
        return rawNextStr;
    }

    // 3. Fallback ONLY when nothing descriptive came back from Parikshak
    if (rawNextStr && CANONICAL_TASK_GRAPH_TITLES[rawNextStr]) {
        return CANONICAL_TASK_GRAPH_TITLES[rawNextStr];
    }

    const prevTitle = (taskTitle || "").trim();
    const phaseMatch = prevTitle.match(/^Phase\s*(\d+)\s*[:\-]\s*(.*)$/i);
    if (phaseMatch) {
        const currentPhase = parseInt(phaseMatch[1], 10);
        const baseTitle = phaseMatch[2].trim();
        return `Phase ${currentPhase + 1}: ${baseTitle}`;
    }

    const cleanTitle = prevTitle.replace(/^[\*\-\#\s]+/, "").trim();
    if (cleanTitle) {
        return `Phase 2: ${cleanTitle}`;
    }

    return rawNextStr ? `Task ${rawNextStr}: Execution & Convergence` : "Phase 2: Execution & Convergence Certification";
}

const invokeParikshak = async (submissionId, traceId, io) => {
    try {
        console.log(`[PARIKSHAK] Starting review for submission ${submissionId}, trace_id: ${traceId}`);

        // 1. Fetch data
        const submission = await TaskSubmission.findById(submissionId).populate('task').populate('user');
        if (!submission || !submission.task || !submission.user) {
            console.error(`[PARIKSHAK] Submission ${submissionId} not found or incomplete data.`);
            return;
        }

        const task = submission.task;
        const user = submission.user;

        const combinedDescription = [
            task.description ? `Task Overview:\n${task.description}` : '',
            submission.notes ? `Candidate Deliverables & Implementation Notes:\n${submission.notes}` : ''
        ].filter(Boolean).join('\n\n') || 'No description provided';

        const submittedByIdentity = {
            user_id: user._id ? user._id.toString() : (user.id || ''),
            canonical_employee_id: user.canonicalEmployeeId || user.employeeId || '',
            name: user.name || '',
            email: user.email || '',
            tenant_id: user.tenantId || 'ten-bhiv-core',
            organization: user.organization || 'BHIV',
            department: user.department ? user.department.toString() : ''
        };

        const canonicalProductId = (task.product || (task.branch && !task.branch.startsWith("blackhole_") && !task.branch.startsWith("sips_") ? task.branch : null) || "BHIV").toUpperCase();
        const canonicalTenantId = task.tenantId || submittedByIdentity.tenant_id || (user.tenantId || "ten-bhiv-core");
        const submittedByName = user.name || user.email || submittedByIdentity.canonical_employee_id || submittedByIdentity.user_id || 'Candidate';
        const activeContext = await fetchActiveProductContext({
            productId: canonicalProductId,
            user,
            employeeId: submittedByIdentity.canonical_employee_id,
            tenantId: canonicalTenantId
        });

        const payload = {
            mode: 'task_review',
            title: task.title || 'Untitled Task',
            task_title: task.title || 'Untitled Task',
            description: combinedDescription,
            task_description: combinedDescription,
            submitted_by: submittedByName,
            submitted_by_identity: submittedByIdentity,
            employee_id: submittedByIdentity.canonical_employee_id || submittedByIdentity.user_id || '',
            tenant_id: canonicalTenantId,
            canonical_employee_id: submittedByIdentity.canonical_employee_id,
            submission: submission.notes || '',

            task_id: task._id ? task._id.toString() : '',
            user_id: user._id ? user._id.toString() : '',
            product_id: canonicalProductId,
            ...activeContext,
            ...buildDocumentPayloadFields(submission),
            repo_url: submission.githubLink || '',
            commit_reference: submission.githubLink || '',
            review_packet_ref: submission.notes && submission.notes.includes('REVIEW_PACKET') ? 'attached' : 'none',
            code_packet_ref: submission.notes && submission.notes.includes('CODE_PACKET') ? 'attached' : 'none',

            github_repo_link: submission.githubLink || '',
            current_task_id: task.task_id || (task._id ? task._id.toString() : ''),
            previous_task_id: task.task_id || (task._id ? task._id.toString() : ''),
            trace_id: traceId
        };

        const targetUrl = PARIKSHAK_URL.endsWith("/parikshak/review")
            ? PARIKSHAK_URL
            : `${PARIKSHAK_URL.replace(/\/$/, "")}/parikshak/review`;

        // 3. Make API call with exponential backoff (3 retries)
        let response = null;
        let attempt = 0;
        let isAuthError = false;
        let authErrorMessage = "";
        const delays = [5000, 15000, 30000]; // 5s, 15s, 30s

        while (attempt <= 3) {
            try {
                const config = {
                    headers: {
                        'Content-Type': 'application/json',
                        'X-BHIV-API-KEY': PARIKSHAK_API_KEY,
                        'X-API-KEY': PARIKSHAK_API_KEY
                    },
                    timeout: PARIKSHAK_TIMEOUT_MS, // 2 minutes (120s) timeout per request
                    validateStatus: (status) => status < 600
                };
                if (PARIKSHAK_TOKEN) {
                    config.headers['Authorization'] = `Bearer ${PARIKSHAK_TOKEN}`;
                }

                const startTime = Date.now();
                const res = await axios.post(targetUrl, payload, config);
                const runtimeMs = Date.now() - startTime;
                console.log(`[PARIKSHAK] API Call completed with status ${res.status} in ${runtimeMs}ms`);

                // Check for HTTP 401/403 or auth error in payload
                if (res.status === 401 || res.status === 403 ||
                    (res.data && typeof res.data.detail === 'string' && (
                        res.data.detail.toLowerCase().includes('not authenticated') ||
                        res.data.detail.toLowerCase().includes('invalid or revoked api key') ||
                        res.data.detail.toLowerCase().includes('insufficient permissions')
                    ))) {
                    isAuthError = true;
                    authErrorMessage = (res.data && res.data.detail) || `HTTP ${res.status} Authentication Failed`;
                    console.error(`[PARIKSHAK] Authentication/permission failure with Parikshak API: ${authErrorMessage}`);
                    response = null; // Do not treat auth failure as candidate submission response
                    break;
                }

                response = res.data;
                break; // Success, exit retry loop
            } catch (err) {
                attempt++;
                console.error(`[PARIKSHAK] API Call network error on attempt ${attempt}:`, err.message);
                if (err.response && (err.response.status === 401 || err.response.status === 403)) {
                    isAuthError = true;
                    authErrorMessage = (err.response.data && err.response.data.detail) || `HTTP ${err.response.status} Authentication Failed`;
                    console.error(`[PARIKSHAK] Authentication failure with Parikshak API: ${authErrorMessage}`);
                    response = null;
                    break;
                }
                if (err.response && err.response.data) {
                    response = err.response.data;
                    break;
                }
                if (attempt <= 3) {
                    const delay = delays[attempt - 1];
                    console.log(`[PARIKSHAK] Retrying in ${delay / 1000}s...`);
                    await sleep(delay);
                }
            }
        }

        // 4. Handle failure to connect or authenticate -> Keep in Pending status for manual review
        if (!response) {
            console.warn(`[PARIKSHAK_PROD_LOG] ⚠️ Review service unavailable or auth failed for submission ${submissionId}. Queuing for manual review.`);
            submission.status = "Pending";
            submission.feedback = isAuthError
                ? `Parikshak AI review service authentication verification in progress (${authErrorMessage}). Your submission is safely queued in Pending status for manual admin review.`
                : "Parikshak AI review service is currently offline. Your submission is queued in Pending status for manual review by an admin.";
            submission.aiReviewDetails = {
                score: null,
                result: "OFFLINE",
                doneWell: "Submission passed initial automated structure intake.",
                missingWork: isAuthError ? "Service authentication verification pending. Awaiting manual admin review." : "Parikshak review service unavailable. Awaiting manual admin review.",
                recommendations: "Your submission has been queued and will be reviewed by an administrator.",
                readiness: "Pending Admin Review"
            };
            submission.parikshakReview = {
                status: "PENDING",
                score: null,
                review: submission.feedback,
                nextTask: "",
                reviewedAt: new Date()
            };
            await submission.save();
            return;
        }

        // Check if response contains an auth error that bypassed status check
        if (response.detail && typeof response.detail === 'string' && (
            response.detail.toLowerCase().includes('not authenticated') ||
            response.detail.toLowerCase().includes('invalid or revoked api key')
        )) {
            submission.status = "Pending";
            submission.feedback = `Parikshak service authentication required (${response.detail}). Submission queued for admin review.`;
            submission.aiReviewDetails = {
                score: null,
                result: "OFFLINE",
                doneWell: "Submission passed initial automated structure intake.",
                missingWork: "Awaiting manual admin review.",
                recommendations: "Your submission has been queued and will be reviewed by an administrator.",
                readiness: "Pending Admin Review"
            };
            submission.parikshakReview = {
                status: "PENDING",
                score: null,
                review: submission.feedback,
                nextTask: "",
                reviewedAt: new Date()
            };
            await submission.save();
            return;
        }

        // 5. Process Review Response
        console.log(`[PARIKSHAK_PROD_LOG] 📊 Processing evaluation response: Status=${response.status || response.result}, Score=${response.score}`);

        const responseStatus = String(response.status || response.result || "").toUpperCase();
        const scoreVal = (response.score !== undefined && response.score !== null)
            ? response.score
            : ((response.readiness_percent !== undefined && response.readiness_percent !== null) ? response.readiness_percent : 0);

        const isApproved = responseStatus === "PASS" || responseStatus === "APPROVED" || responseStatus === "SUCCESS";
        const finalStatus = isApproved ? "Approved" : "Rejected";
        const passFailStatus = response.result || response.status || (isApproved ? "PASS" : (responseStatus === "PARTIAL" ? "PARTIAL" : "FAIL"));

        let reviewText = response.review || response.detail || response.reason || "";
        if (!reviewText && response.failure_type) {
            reviewText = `Evaluation check failed (${response.failure_type}): Please ensure a valid GitHub repository URL or deliverable document (.pdf/.md/.docx/.txt) is attached and detailed task notes (>50 words) are provided.`;
        }

        // Extract deep engineering review details from Parikshak payload
        const engReview = response.engineering_review || response.analysis?.engineering_review || response.review?.analysis?.engineering_review || {};
        const preflight = response.preflight_diagnostics || response.review?.preflight_diagnostics || {};
        const rawFailureReasons = Array.isArray(response.failure_reasons) ? response.failure_reasons : (Array.isArray(response.review?.failure_reasons) ? response.review.failure_reasons : []);
        const rawImprovementHints = Array.isArray(response.improvement_hints) ? response.improvement_hints : (Array.isArray(response.review?.improvement_hints) ? response.review.improvement_hints : []);
        const whatsDoneWellList = Array.isArray(engReview.whats_done_well) ? engReview.whats_done_well : (Array.isArray(response.review?.whats_done_well) ? response.review.whats_done_well : []);

        // Structured What Was Done Well
        let doneWell = "";
        if (response.review_details?.done_well) {
            doneWell = response.review_details.done_well;
        } else if (whatsDoneWellList.length > 0) {
            doneWell = whatsDoneWellList.map(item => `• ${item}`).join('\n');
        } else {
            doneWell = isApproved
                ? "• Verified clean codebase architecture and completed deliverables."
                : "• Codebase metadata and submission structure received by Parikshak.";
        }

        // Structured Missing Work / Actionable Fixes Checklist
        let missingWork = "";
        if (response.review_details?.missing_work) {
            missingWork = response.review_details.missing_work;
        } else {
            const missingItems = [];
            if (preflight && !preflight.repo_accessible) {
                missingItems.push(`Repository Access: ${preflight.error_message || 'HTTP 401 Unauthorized (Private Repository)'}. Ensure repository is public or invite evaluator credentials with read access.`);
            }
            if (Array.isArray(engReview.required_fixes) && engReview.required_fixes.length > 0) {
                engReview.required_fixes.forEach(fix => {
                    if (fix === 'integration_fail') {
                        missingItems.push('Automated tests missing or failed. Add passing unit tests in tests/ directory and verify entrypoints.');
                    } else {
                        missingItems.push(fix);
                    }
                });
            } else if (rawFailureReasons.length > 0) {
                rawFailureReasons.forEach(reason => {
                    if (reason === 'integration_fail') {
                        missingItems.push('Automated tests missing or failed. Add passing unit tests in tests/ directory and verify entrypoints.');
                    } else if (reason === 'schema_violation') {
                        missingItems.push('Mandatory structural files missing (e.g., README.md, package.json, requirements.txt).');
                    } else {
                        missingItems.push(reason);
                    }
                });
            }
            if (Array.isArray(engReview.missing_incomplete) && engReview.missing_incomplete.length > 0) {
                engReview.missing_incomplete.forEach(item => {
                    if (!missingItems.includes(item)) missingItems.push(item);
                });
            }
            if (missingItems.length === 0) {
                missingWork = isApproved ? "None" : "• Revisions required before production sign-off.";
            } else {
                missingWork = missingItems.map(item => item.startsWith('•') ? item : `• ${item}`).join('\n');
            }
        }

        // Structured Recommendations & Action Plan
        let recommendations = "";
        if (response.review_details?.recommendations) {
            recommendations = response.review_details.recommendations;
        } else {
            const recItems = [];
            if (rawImprovementHints.length > 0) {
                rawImprovementHints.forEach(h => recItems.push(h));
            }
            if (Array.isArray(engReview.next_3_tasks) && engReview.next_3_tasks.length > 0) {
                recItems.push(`Remediation Plan: ${engReview.next_3_tasks.join('; ')}`);
            }
            if (recItems.length === 0) {
                recommendations = isApproved
                    ? "Proceed to the next assigned engineering milestone."
                    : "Address the missing work checklist, commit changes to your repository, and click 'Resubmit Work'.";
            } else {
                recommendations = recItems.map(item => item.startsWith('•') ? item : `• ${item}`).join('\n');
            }
        }

        const readiness = response.review_details?.readiness || (isApproved ? "Production Ready" : "Requires Revisions");

        // Construct comprehensive, human-readable finalFeedback
        const finalFeedback = [
            `Parikshak Assessment: ${passFailStatus} (Score: ${scoreVal}/100) - ${readiness}`,
            reviewText ? `\nSummary:\n${reviewText}` : '',
            missingWork && missingWork !== 'None' ? `\n\nMissing Work / Actionable Fixes Checklist:\n${missingWork}` : '',
            recommendations ? `\n\nRecommended Steps:\n${recommendations}` : '',
            doneWell ? `\n\nWhat Was Done Well:\n${doneWell}` : ''
        ].filter(Boolean).join('');

        const nextTaskName = response.next_task || (response.next_task_proposal && response.next_task_proposal.title) || "";

        // Update submission
        submission.status = finalStatus;
        submission.feedback = finalFeedback;
        submission.aiReviewDetails = {
            score: scoreVal,
            result: passFailStatus,
            doneWell,
            missingWork,
            recommendations,
            readiness
        };
        submission.parikshakReview = {
            status: passFailStatus,
            score: scoreVal,
            review: finalFeedback,
            nextTask: nextTaskName,
            reviewedAt: new Date()
        };
        await submission.save();

        // Phase 2: MasterDB Integration - Candidate Execution History (Disabled per user preference)
        // TaskEvaluation records will not be automatically generated on submission review.

        // Update task status and emit events
        let execContext;
        try {
            if (finalStatus === "Approved") {
                try {
                    execContext = await emitTaskCompletedEvent(submission, traceId, task.branch);
                    console.log(`[TRACE_EMITTED] Task completed (Automated) - trace_id=${execContext?.traceId}`);
                } catch (traceErr) {
                    console.warn(`[TRACE_WARNING] Lifecycle event emission failed (non-fatal):`, traceErr.message);
                }

                // Phase 2: KARMA Runtime Integration
                try {
                    const karmaClient = require('./karmaClient');
                    await karmaClient.signalTaskCompleted(user._id.toString(), traceId);
                    console.log(`[KARMA] signalTaskCompleted emitted for ${user._id}`);
                } catch (karmaErr) {
                    console.warn(`[KARMA] Failed to emit signalTaskCompleted:`, karmaErr.message);
                }

                if (task.status !== "Completed") {
                    task.status = "Completed";
                    task.closedAt = task.closedAt || new Date();
                    task.progress = 100;
                    await task.save();
                }

                // Phase 3: Next Task Proposal Preparation (Feature 6: Governed Human Review Confirmation)
                console.log(`[PARIKSHAK] Phase 3: Preparing next task proposal for assignee ${task.assignee}`);

                const nextTaskObj = (typeof response.canonical_next_task_packet === 'object' && response.canonical_next_task_packet)
                    || (typeof response.next_task_details === 'object' && response.next_task_details)
                    || (typeof response.next_task_proposal === 'object' && response.next_task_proposal)
                    || (typeof response.next_task === 'object' && response.next_task)
                    || null;

                const masterPrompt = response.master_prompt 
                    || nextTaskObj?.master_prompt 
                    || nextTaskObj?.description 
                    || "";

                const rawNext = typeof response.next_task === 'string' ? response.next_task : (nextTaskObj?.task_id || "");
                // Feature 7: Deterministic and descriptive next-task title without infinite regex prefix loops
                const nextTaskTitle = resolveDeterministicNextTaskTitle(rawNext, task.title, nextTaskObj);
                const nextTaskId = (nextTaskObj?.task_id || (typeof response.next_task === 'string' && /^T-[A-Z]{3}-[A-Z]?\d+$/i.test(response.next_task.trim()) ? response.next_task.trim() : "") || "").trim();

                let nextTaskDescription = masterPrompt || nextTaskObj?.description || nextTaskObj?.objective || "";
                if (!nextTaskDescription) {
                    nextTaskDescription = masterPrompt || `Next production phase following successful evaluation of '${task.title}'.\n\nAutomated AI Review Summary:\n${doneWell}\n\nRecommended Guidelines:\n${recommendations}`;
                }

                // Feature 8: Broaden deduplication query across active and completed states (ignoring generic sentinels)
                const existingTask = await Task.findOne(
                    buildNextTaskDedupQuery({ assigneeId: task.assignee, nextTaskId, nextTaskTitle })
                );

                if (existingTask) {
                    console.log(`[PHASE 3] Next task "${nextTaskTitle}" already exists for assignee (status: ${existingTask.status}). Skipping duplicate creation.`);
                } else {
                    console.log(`[PHASE 3] Next task "${nextTaskTitle}" prepared for confirmed human review approval (Feature 6: automatic Task.save race condition eliminated).`);
                }

                // Store next-task proposal in submission for human review modal and approve-and-assign-next workflow
                if (submission.parikshakReview) {
                    submission.parikshakReview.nextTask = nextTaskTitle;
                    submission.parikshakReview.nextTaskId = nextTaskId;
                    submission.parikshakReview.nextTaskProposal = {
                        task_id: nextTaskId,
                        title: nextTaskTitle,
                        description: nextTaskDescription,
                        master_prompt: masterPrompt,
                        estimated_minutes: nextTaskObj?.estimated_minutes || 240,
                        objective: nextTaskObj?.objective || nextTaskDescription
                    };
                    await submission.save();
                }
                // End Phase 3

            } else {
                // Task needs revisions - reopen task into In Progress so candidate can resubmit work
                task.status = "In Progress";
                if ((Number(task.progress) || 0) >= 100) {
                    task.progress = 50;
                }
                task.closedAt = null;
                await task.save();

                execContext = await emitTaskFailedEvent(
                    submission,
                    finalFeedback || "submission_rejected_by_ai",
                    traceId,
                    task.branch
                );
                console.log(`[TRACE_EMITTED] Task reopened for candidate revision - trace_id=${execContext?.traceId}`);
            }
        } catch (execErr) {
            console.error("[TRACE_FAILURE] Failed to emit automated review event:", execErr);
        }

        // Emit Socket Events for real-time updates across candidate & admin views
        if (io) {
            io.emit("submission-reviewed", {
                submission,
                trace_id: execContext?.traceId,
                automated: true
            });
            io.emit("task:updated", task);
            io.emit("task-updated", task);
        }

        const statusMessage = finalStatus === "Approved"
            ? "has been approved by Parikshak AI."
            : `requires revisions (Score: ${scoreVal}/100). Review the feedback checklist and click 'Resubmit Work'.`;

        await Notification.create({
            recipient: user._id,
            type: "submission_reviewed",
            title: `Automated Review: ${finalStatus === "Approved" ? "Approved" : "Revisions Required"}`,
            message: `Your submission for task '${task.title}' ${statusMessage}`,
            task: task._id
        });

        console.log(`[PARIKSHAK] Finished automated review workflow for submission ${submissionId}`);

    } catch (error) {
        console.error(`[PARIKSHAK] Critical error in review workflow for submission ${submissionId}:`, error);
    }
};

const triggerReview = async ({
    submission,
    task,
    userName = "Candidate",
    io = null,
    Notification: NotificationModel = Notification,
    TaskSubmission: TaskSubmissionModel = TaskSubmission
} = {}) => {
    try {
        if (!submission || !task) return;

        const subId = typeof submission === 'string' ? submission : (submission._id || "sub-default");
        const taskId = typeof task === 'string' ? task : (task._id || "task-default");
        const userId = typeof submission === 'object' ? (submission.user || "user-001") : "user-001";

        const combinedDescription = [
            task.description ? `Task Overview:\n${task.description}` : '',
            submission.notes ? `Candidate Deliverables & Implementation Notes:\n${submission.notes}` : ''
        ].filter(Boolean).join('\n\n') || 'No description provided';

        const canonicalProductId = (task.product || (task.branch && !task.branch.startsWith("blackhole_") && !task.branch.startsWith("sips_") ? task.branch : null) || "BHIV").toUpperCase();
        const activeContext = await fetchActiveProductContext({
            productId: canonicalProductId,
            user: typeof submission.user === 'object' ? submission.user : { _id: userId },
            tenantId: task.tenantId || submission.tenantId
        });

        const payload = {
            mode: 'task_review',
            title: task.title || 'Untitled Task',
            task_title: task.title || 'Untitled Task',
            description: combinedDescription,
            task_description: combinedDescription,
            submitted_by: userName || 'Candidate',
            product_id: canonicalProductId,
            ...activeContext,
            ...buildDocumentPayloadFields(submission),
            submission: submission.notes || '',
            repo_url: submission.githubLink || '',
            github_repo_link: submission.githubLink || '',
            current_task_id: task.task_id || (task._id ? task._id.toString() : ''),
            previous_task_id: task.task_id || (task._id ? task._id.toString() : ''),
            trace_id: submission.trace_id || `trace-bhiv-${subId}`
        };

        const config = {
            headers: {
                'Content-Type': 'application/json',
                'X-BHIV-API-KEY': PARIKSHAK_API_KEY,
                'X-API-KEY': PARIKSHAK_API_KEY
            },
            timeout: PARIKSHAK_TIMEOUT_MS
        };
        if (PARIKSHAK_TOKEN) {
            config.headers['Authorization'] = `Bearer ${PARIKSHAK_TOKEN}`;
        }

        const targetUrl = resolveParikshakReviewUrl();

        const res = await axios.post(targetUrl, payload, config);
        const response = res.data;

        const responseStatus = String(response.status || response.result || "").toUpperCase();
        const scoreVal = (response.score !== undefined && response.score !== null)
            ? response.score
            : ((response.readiness_percent !== undefined && response.readiness_percent !== null) ? response.readiness_percent : 0);

        let reviewText = response.review || response.detail || response.reason || "";
        if (!reviewText && Array.isArray(response.failure_reasons) && response.failure_reasons.length > 0) {
            reviewText = response.failure_reasons.join('\n');
        }
        if (!reviewText) {
            reviewText = "Submission did not pass automated AI evaluation criteria.";
        }

        let finalStatus = "Pending";
        if (responseStatus === "PASS" || responseStatus === "APPROVED" || responseStatus === "SUCCESS") {
            finalStatus = "Approved";
        } else {
            finalStatus = "Pending"; // Queue for manual admin review
        }

        if (TaskSubmissionModel && TaskSubmissionModel.findByIdAndUpdate) {
            await TaskSubmissionModel.findByIdAndUpdate(subId, {
                $set: {
                    status: finalStatus,
                    feedback: reviewText,
                    parikshakReview: {
                        status: response.status || finalStatus,
                        score: scoreVal,
                        review: reviewText,
                        nextTask: response.next_task || "",
                        reviewedAt: new Date()
                    },
                    aiReviewDetails: {
                        score: scoreVal,
                        result: response.status || finalStatus,
                        doneWell: reviewText,
                        missingWork: finalStatus === "Approved" ? "None" : reviewText,
                        recommendations: "Review AI guidelines and update code",
                        readiness: finalStatus === "Approved" ? "Production Ready" : "Requires Revisions"
                    }
                }
            });
        }

        if (NotificationModel && NotificationModel.create) {
            try {
                await NotificationModel.create({
                    recipient: userId,
                    type: "submission_reviewed",
                    title: `AI Review: ${response.status || finalStatus} (${scoreVal}/100)`,
                    message: reviewText,
                    task: taskId
                });
            } catch (err) {
                console.warn("[PARIKSHAK] Notification creation failed:", err.message);
            }
        }

        if (io && io.emit) {
            io.emit("parikshak:review-complete", {
                submissionId: subId,
                taskId: taskId,
                userId: userId,
                status: response.status || finalStatus,
                score: scoreVal,
                nextTask: response.next_task || ""
            });
        }
    } catch (err) {
        console.error("[PARIKSHAK] triggerReview failed:", err.message);
    }
};

const evaluateParikshakSubmission = async (submissionId, traceId) => {
    const submission = await TaskSubmission.findById(submissionId).populate('task').populate('user');
    if (!submission || !submission.task || !submission.user) {
        throw new Error(`Submission ${submissionId} not found or incomplete data.`);
    }

    const task = submission.task;
    const user = submission.user;

    const combinedDescription = [
        task.description ? `Task Overview:\n${task.description}` : '',
        submission.notes ? `Candidate Deliverables & Implementation Notes:\n${submission.notes}` : ''
    ].filter(Boolean).join('\n\n') || 'No description provided';

    const canonicalProductId = (task.product || (task.branch && !task.branch.startsWith("blackhole_") && !task.branch.startsWith("sips_") ? task.branch : null) || "BHIV").toUpperCase();
    const canonicalTenantId = task.tenantId || user.tenantId || "ten-bhiv-core";
    const employeeIdVal = user.canonicalEmployeeId || user.employeeId || '';
    const activeContext = await fetchActiveProductContext({
        productId: canonicalProductId,
        user,
        employeeId: employeeIdVal,
        tenantId: canonicalTenantId
    });

    const payload = {
        mode: 'task_review',
        title: task.title || 'Untitled Task',
        task_title: task.title || 'Untitled Task',
        description: combinedDescription,
        task_description: combinedDescription,
        submitted_by: user.name || user.email || user._id.toString(),
        employee_id: employeeIdVal || (user._id ? user._id.toString() : ''),
        tenant_id: canonicalTenantId,
        submission: submission.notes || '',
        task_id: task._id ? task._id.toString() : '',
        user_id: user._id ? user._id.toString() : '',
        product_id: canonicalProductId,
        ...activeContext,
        ...buildDocumentPayloadFields(submission),
        repo_url: submission.githubLink || '',
        commit_reference: submission.githubLink || '',
        review_packet_ref: submission.notes && submission.notes.includes('REVIEW_PACKET') ? 'attached' : 'none',
        code_packet_ref: submission.notes && submission.notes.includes('CODE_PACKET') ? 'attached' : 'none',
        github_repo_link: submission.githubLink || '',
        current_task_id: task.task_id || (task._id ? task._id.toString() : ''),
        previous_task_id: task.task_id || (task._id ? task._id.toString() : ''),
        trace_id: traceId || `trace-parikshak-${Date.now()}`
    };

    let response = null;
    const targetUrl = resolveParikshakReviewUrl();

    try {
        const config = {
            headers: {
                'Content-Type': 'application/json',
                'X-BHIV-API-KEY': PARIKSHAK_API_KEY,
                'X-API-KEY': PARIKSHAK_API_KEY
            },
            timeout: PARIKSHAK_TIMEOUT_MS
        };
        if (PARIKSHAK_TOKEN) {
            config.headers['Authorization'] = `Bearer ${PARIKSHAK_TOKEN}`;
        }
        const res = await axios.post(targetUrl, payload, config);
        response = res.data;
    } catch (err) {
        console.warn(`[PARIKSHAK] Direct API call to ${targetUrl} failed/timed out: ${err.message}. Generating fallback evaluation result.`);
    }

    if (!response || typeof response === 'string' || (response.score === undefined && response.status === undefined && response.result === undefined)) {
        return {
            isOffline: true,
            submissionId: submission._id,
            taskId: task._id,
            taskTitle: task.title,
            assigneeId: user._id,
            assigneeName: user.name,
            score: null,
            result: "OFFLINE",
            status: "OFFLINE",
            doneWell: null,
            missingWork: "Parikshak AI review service is currently offline or unreachable. Manual review required.",
            recommendations: "Please manually review the candidate submission deliverables.",
            readiness: "Requires Manual Review",
            nextTask: null
        };
    }

    const responseStatus = String(response.status || response.result || "PASS").toUpperCase();
    const scoreVal = (response.score !== undefined && response.score !== null)
        ? response.score
        : ((response.readiness_percent !== undefined && response.readiness_percent !== null) ? response.readiness_percent : null);

    const isPass = responseStatus === "PASS" || responseStatus === "APPROVED" || responseStatus === "SUCCESS" || (scoreVal !== null && scoreVal >= 70);
    const result = isPass ? "PASS" : (responseStatus === "PARTIAL" ? "PARTIAL" : "FAIL");

    const engReview = response.engineering_review || response.analysis?.engineering_review || {};
    const preflight = response.preflight_diagnostics || {};
    const rawFailureReasons = Array.isArray(response.failure_reasons) ? response.failure_reasons : [];
    const rawImprovementHints = Array.isArray(response.improvement_hints) ? response.improvement_hints : [];
    const whatsDoneWellList = Array.isArray(engReview.whats_done_well) ? engReview.whats_done_well : [];

    let doneWell = response.review_details?.done_well;
    if (!doneWell && whatsDoneWellList.length > 0) {
        doneWell = whatsDoneWellList.map(item => `• ${item}`).join('\n');
    }
    if (!doneWell) {
        doneWell = response.review || (isPass ? "Clean codebase architecture matching specifications." : "Codebase structure intake verified.");
    }

    let missingWork = response.review_details?.missing_work;
    if (!missingWork) {
        const missingItems = [];
        if (preflight && !preflight.repo_accessible) {
            missingItems.push(`Repository Access: ${preflight.error_message || 'HTTP 401 Unauthorized (Private Repository)'}. Ensure repo is public.`);
        }
        if (Array.isArray(engReview.required_fixes) && engReview.required_fixes.length > 0) {
            engReview.required_fixes.forEach(f => missingItems.push(f));
        } else if (rawFailureReasons.length > 0) {
            rawFailureReasons.forEach(r => missingItems.push(r === 'integration_fail' ? 'Automated tests missing or failed. Add passing unit tests in tests/.' : r));
        }
        if (Array.isArray(engReview.missing_incomplete) && engReview.missing_incomplete.length > 0) {
            engReview.missing_incomplete.forEach(i => { if (!missingItems.includes(i)) missingItems.push(i); });
        }
        missingWork = missingItems.length > 0 ? missingItems.map(i => i.startsWith('•') ? i : `• ${i}`).join('\n') : (isPass ? "None" : "Revisions required.");
    }

    let recommendations = response.review_details?.recommendations;
    if (!recommendations) {
        const recItems = [...rawImprovementHints];
        if (Array.isArray(engReview.next_3_tasks) && engReview.next_3_tasks.length > 0) {
            recItems.push(`Remediation Plan: ${engReview.next_3_tasks.join('; ')}`);
        }
        recommendations = recItems.length > 0 ? recItems.map(i => i.startsWith('•') ? i : `• ${i}`).join('\n') : (isPass ? "Proceed to next assigned task." : "Review checklist, fix identified gaps, and resubmit.");
    }
    const readiness = response.review_details?.readiness || (isPass ? "Production Ready" : "Requires Revisions");

    const nextTaskObj = (typeof response.canonical_next_task_packet === 'object' && response.canonical_next_task_packet)
        || (typeof response.next_task_details === 'object' && response.next_task_details)
        || (typeof response.next_task_proposal === 'object' && response.next_task_proposal)
        || (typeof response.next_task === 'object' && response.next_task)
        || null;

    // Feature 7: Deterministic and descriptive next-task title resolution
    const rawNext = typeof response.next_task === 'string' ? response.next_task : (nextTaskObj?.task_id || "");
    const nextTaskTitle = resolveDeterministicNextTaskTitle(rawNext, task.title, nextTaskObj);
    const nextTaskId = (nextTaskObj?.task_id || (typeof response.next_task === 'string' && /^T-[A-Z]{3}-[A-Z]?\d+$/i.test(response.next_task.trim()) ? response.next_task.trim() : "") || "").trim();

    let nextTaskDesc = "";
    let masterPrompt = response.master_prompt || "";
    let deliverables = [];
    let acceptanceCriteria = [];

    if (nextTaskObj) {
        if (!masterPrompt && nextTaskObj.master_prompt) {
            masterPrompt = nextTaskObj.master_prompt;
        }
        nextTaskDesc = masterPrompt || nextTaskObj.description || nextTaskObj.objective || "";
        deliverables = Array.isArray(nextTaskObj.deliverables) ? nextTaskObj.deliverables : [];
        acceptanceCriteria = Array.isArray(nextTaskObj.acceptance_criteria) ? nextTaskObj.acceptance_criteria : [];
    } else if (typeof response.next_task === 'string' && response.next_task.trim()) {
        nextTaskDesc = masterPrompt || "";
    }

    let pdfPrompt = masterPrompt || nextTaskDesc || "";
    if (!pdfPrompt) {
        const sections = [];
        if (deliverables.length > 0) {
            sections.push("## Required Technical Deliverables\n" + deliverables.map(d => `- ${d}`).join("\n"));
        }
        if (acceptanceCriteria.length > 0) {
            sections.push("## Acceptance Criteria & Quality Gates\n" + acceptanceCriteria.map(c => `- ${c}`).join("\n"));
        }
        // Fallback only when Parikshak returned no prompt, description, deliverables, or criteria
        if (sections.length === 0) {
            sections.push(`## Fallback Task Brief\n- Complete deliverables and verification for '${nextTaskTitle}'.`);
        }
        pdfPrompt = sections.join("\n\n");
    }

    return {
        isOffline: false,
        submissionId: submission._id,
        taskId: task._id,
        taskTitle: task.title,
        assigneeId: user._id,
        assigneeName: user.name,
        score: scoreVal,
        result: result,
        status: result,
        doneWell,
        missingWork,
        recommendations,
        readiness,
        nextTask: nextTaskTitle ? {
            task_id: nextTaskId,
            title: nextTaskTitle,
            description: nextTaskDesc || nextTaskTitle,
            masterPrompt: pdfPrompt || nextTaskDesc || "",
            notes: pdfPrompt || nextTaskDesc || "",
            deliverables: deliverables,
            acceptanceCriteria: acceptanceCriteria,
            priority: task.priority || "Medium",
            department: task.department || null,
            branch: task.branch || null,
            product: task.product || "BHIV",
            tenantId: task.tenantId || "ten-bhiv-core"
        } : null
    };
};

const withdrawKnowledgeContext = async ({ productId, individualId, contextId, deletedBy, deletionReason }) => {
    try {
        const payload = {
            product_id: productId,
            individual_id: individualId,
            context_id: contextId,
            deleted_by: deletedBy,
            deletion_reason: deletionReason
        };
        const config = {
            headers: { 'Content-Type': 'application/json' },
            timeout: 5000,
            validateStatus: (s) => s < 600
        };
        if (PARIKSHAK_API_KEY) {
            config.headers['x-api-key'] = PARIKSHAK_API_KEY;
        }
        if (PARIKSHAK_TOKEN) {
            config.headers['Authorization'] = `Bearer ${PARIKSHAK_TOKEN}`;
        }
        const parikshakBase = resolveParikshakBaseUrl();
        const res = await axios.post(`${parikshakBase}/api/v1/knowledge/withdraw`, payload, config);
        return res.data;
    } catch (err) {
        console.warn(`[PARIKSHAK_WITHDRAW] Error notifying Parikshak:`, err.message);
        return { status: "OFFLINE_FALLBACK", error: err.message };
    }
};

const submitTaskForReview = invokeParikshak;

module.exports = {
    invokeParikshak,
    submitTaskForReview,
    triggerReview,
    evaluateParikshakSubmission,
    resolveDeterministicNextTaskTitle,
    isUniqueCanonicalTaskId,
    buildNextTaskDedupQuery,
    resolvePersistedNextTaskId,
    withdrawKnowledgeContext,
    CANONICAL_TASK_GRAPH_TITLES
};

