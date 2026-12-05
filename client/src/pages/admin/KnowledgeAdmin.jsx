import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import axios from 'axios';
import { API_URL, getAuthToken } from '@/lib/api';
import { useAuth } from '@/context/auth-context';
import { useSocket } from '@/context/socket-context';
import { 
    User, Users, Sparkles, CheckCircle2, AlertCircle, RefreshCw, 
    Search, BookOpen, Clock, ShieldCheck, 
    FileText, Eye, Check, X, Filter, Database, Layers, 
    Copy, Edit3, Plus, History, AlertTriangle, CheckSquare, XCircle, ArrowUpDown, Trash2
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
    DialogFooter
} from '@/components/ui/dialog';
import { toast } from '@/hooks/use-toast';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '@/components/ui/tooltip';

// Helper to construct product-specific AI prompt for Agentic IDE
const buildContextGenerationPrompt = (productId, productName) => {
    const effectiveId = (productId || '').trim();
    const effectiveName = (productName || '').trim();
    
    let productHeader = '';
    if (effectiveId || effectiveName) {
        productHeader = `\n\nTarget Product Details:\n- Product Name: ${effectiveName || effectiveId}\n- Product ID: ${effectiveId || 'N/A'}\n`;
    }

    return `Analyze my complete project workspace and generate a comprehensive product-specific knowledge context for Parikshak's Knowledge Admin.${productHeader}
Review all relevant source code, documentation, task descriptions, PDFs, previous assignments, completed tasks, ongoing tasks, and pending requirements.

Include:

- Product name, purpose, and objectives.${effectiveName ? ` (Target: ${effectiveName})` : ''}
- Complete product architecture and technology stack.
- All assigned tasks and their acceptance criteria.
- Completed, ongoing, and pending work.
- Implemented features and functionalities.
- APIs, database schemas, and integration details.
- Testing results and implementation evidence.
- Known issues, dependencies, limitations, and remaining work.

Generate a single consolidated, structured, plain-text context compatible with the Knowledge Admin sample format.

Cover the entire product, not just the current task. If multiple products exist, generate a separate context for each product. Do not fabricate information or include credentials, API keys, tokens, or secrets.

The generated context must be ready for management review and subsequent submission to Parikshak's Knowledge Admin.`;
};

// Standardized Sample Knowledge Templates for Multi-Product Grounding
const SAMPLE_TEMPLATES = [
    {
        id: "bhiv-sec10",
        label: "BHIV: Threat Intelligence (Section 10)",
        productId: "BHIV",
        productName: "BHIV Enterprise Operating System",
        text: `BHIV vNEXT 10-Day Integrated Build. Section 10: Threat correlation and incident intelligence.
Mission: Multi-signal correlation, incident timeline reconstruction, severity/confidence analysis, and adaptive security intelligence across MANTRA, TANTRA, YANTRA, and VAJRA.
Deliverables:
1. Multi-signal rule engine correlating suspicious endpoints, failed authentication spikes, and lateral movement traces.
2. Canonical incident timeline with plain-English human-readable explainability.
3. Automated review verification passing testing_evidence/run_all.py test harness with zero false flags.`
    },
    {
        id: "niyantran-core",
        label: "NIYANTRAN: Workflow Engine",
        productId: "NIYANTRAN",
        productName: "Niyantran Task Workflow Engine",
        text: `Niyantran Full-Stack Integration & Governance Hub.
Scope: Real-time WebSocket compliance monitoring, role-aware Knowledge Admin UI, task assignment lifecycle, and department DAG synchronization.
Deliverables:
1. Clean role-aware Knowledge Admin interface with isolated dedicated employee tracks and global admin telemetry.
2. Single-shift atomic task scoping (strictly 180-360 minutes / 240 mins estimated default).
3. Persistent multi-product context injection with instant real-time synchronization.`
    },
    {
        id: "parikshak-rag",
        label: "PARIKSHAK: Review Runtime",
        productId: "PARIKSHAK",
        productName: "Parikshak Engineering Review Runtime",
        text: `Parikshak Autonomous Review Engine & Knowledge RAG Grounding.
Scope: Deterministic submission scoring, automated code inspection, dynamic next-task synthesis, and RS256 token verification.
Deliverables:
1. Product knowledge grounding against canonical syllabus DAGs without false out-of-syllabus penalties.
2. Zero-drift evaluation contracts and Governor approval webhook synchronization.
3. Strict multi-tenant isolation and immutable audit trail generation.`
    },
    {
        id: "trinetra-agent",
        label: "TRINETRA: Activity Agent",
        productId: "TRINETRA",
        productName: "TRINETRA Monitoring & Activity Engine",
        text: `TRINETRA Employee Activity Agent & Telemetry Pipeline.
Scope: Electron desktop activity tracking agent, background daemon resilience, and real-time monitoring sync with Niyantran.
Deliverables:
1. Zero-data-loss session persistence in activityTracker.js across network retry scenarios.
2. Real-time active time tracking, keystroke/mouse activity weighting, and intelligent screenshot capture engine.
3. Clean day-end reporting workflow and unified attendance telemetry synchronization.`
    },
    {
        id: "tantra-bridge",
        label: "TANTRA: Orchestration Bridge",
        productId: "TANTRA",
        productName: "Tantra Orchestration Bridge",
        text: `TANTRA Orchestration Bridge & Execution Coordination.
Scope: Cross-system workflow dispatch, deterministic consensus validation, and peer-to-peer event routing across distributed nodes.
Deliverables:
1. Fail-closed tenant isolation enforcing boundaries across all execution commands.
2. High-throughput event pipeline with guaranteed idempotency and state reconciliation.`
    },
    {
        id: "vajra-trust",
        label: "VAJRA: Trust & Provenance",
        productId: "VAJRA",
        productName: "Vajra Trust & Provenance Core",
        text: `VAJRA Trust, Provenance & AI Bridge.
Scope: Blockchain transaction replay, cryptographic provenance ledger, authority lifecycle, and recovery trust package.
Deliverables:
1. Canonical transaction signing and replay protection with RS256 token verification.
2. User-facing identity, consent, access revocation, and proof of state consistency.
3. Bridge contracts between VAJRA trust anchor and AI/ML evaluation pipelines.`
    }
];

const STANDARD_PRODUCTS = [
    { id: "BHIV", name: "BHIV Enterprise Operating System" },
    { id: "NIYANTRAN", name: "Niyantran Task Workflow Engine" },
    { id: "PARIKSHAK", name: "Parikshak Engineering Review Runtime" },
    { id: "TRINETRA", name: "TRINETRA Monitoring & Activity Engine" },
    { id: "TANTRA", name: "Tantra Orchestration Bridge" },
    { id: "VAJRA", name: "Vajra Trust & Provenance Core" },
    { id: "SAMVAD", name: "Samvad Real-Time Collaboration" },
    { id: "UNIGURU", name: "UniGuru Autonomous Learning Core" },
    { id: "DRISHTI", name: "Drishti Computer Vision Runtime" },
    { id: "PRAVESH", name: "Pravesh Access & Identity Gate" }
];

const buildPrefilledContextDraft = ({ productId, productName, taskInfo, templates }) => {
    const cleanId = (productId || 'BHIV').trim().toUpperCase();
    const matchedProduct = STANDARD_PRODUCTS.find((p) => p.id === cleanId);
    const displayName = (productName || matchedProduct?.name || cleanId).trim();
    const matchedTemplate = (templates || []).find((tpl) => tpl.productId === cleanId);

    const taskTitle = (taskInfo?.taskTitle || '').trim();
    const taskId = (taskInfo?.taskId || '').trim();
    const taskDesc = (taskInfo?.description || '').trim();
    const taskScope = (taskInfo?.scope || '').trim();
    const taskOutcome = (taskInfo?.expectedOutcome || '').trim();
    const taskCriteria = (taskInfo?.acceptanceCriteria || '').trim();

    if (taskTitle || taskDesc || taskScope || taskCriteria) {
        const lines = [
            `Product: ${displayName} (Product ID: ${cleanId})`,
            taskTitle ? `Task Reference: ${taskTitle}${taskId ? ` (${taskId})` : ''}` : null,
            '',
            taskDesc ? `1. PURPOSE & TASK OBJECTIVE\n${taskDesc}` : null,
            taskScope ? `\n2. SCOPE & DELIVERABLES\n${taskScope}` : null,
            taskOutcome ? `\n3. EXPECTED OUTCOME\n${taskOutcome}` : null,
            taskCriteria ? `\n4. ACCEPTANCE CRITERIA\n- ${taskCriteria}` : null,
            matchedTemplate ? `\n5. PRODUCT ARCHITECTURE & BASELINE\n${matchedTemplate.text}` : null,
        ].filter((part) => part !== null);

        const content = lines.join('\n').trim();
        const summary = `Grounding context for ${cleanId} (${displayName})${taskTitle ? ` scoped to "${taskTitle}"` : ''}. Defines deliverables, architecture baseline, and acceptance criteria for Parikshak evaluation.`;
        return { displayName, content, summary };
    }

    if (matchedTemplate) {
        return {
            displayName: matchedTemplate.productName || displayName,
            content: matchedTemplate.text,
            summary: `${matchedTemplate.productName || displayName} (${cleanId}) grounding specification covering architecture, deliverables, and automated verification criteria.`
        };
    }

    return {
        displayName,
        content: `Product: ${displayName} (Product ID: ${cleanId})\nPurpose: Engineering deliverables, API contracts, architecture standards, and automated test verification for ${displayName}.`,
        summary: `Grounding specification for ${displayName} (${cleanId}) covering architecture, deliverables, and verification criteria.`
    };
};

const KnowledgeAdmin = () => {
    const location = useLocation();
    const { user } = useAuth();
    const { socket } = useSocket();

    // Governor / Admin Role Determination
    const isGovernor = useMemo(() => {
        if (!user) return false;
        const role = (user.role || '').trim().toLowerCase();
        const email = (user.email || '').trim().toLowerCase();
        const cid = (user.canonicalEmployeeId || user.employeeId || user.userId || user.id || '').trim().toUpperCase();

        const CANONICAL_GOVERNOR_IDS = ['EMP-BHIV-GOV-01', 'USR-GOV-001'];
        const AUTHORIZED_GOVERNOR_EMAILS = [
            'akash@blackhole.ai',
            'akash@blackholeinfiverse.com',
            'ansh@blackhole.ai',
            'governor@blackhole.ai'
        ];
        const RESTRICTED_ROLES = ['intern', 'student', 'employee', 'reviewer', 'operator', 'user'];

        if (CANONICAL_GOVERNOR_IDS.includes(cid)) return true;
        if (AUTHORIZED_GOVERNOR_EMAILS.includes(email)) return true;
        if (RESTRICTED_ROLES.includes(role)) return false;
        if (role === 'governor' || role === 'admin') return true;

        return false;
    }, [user]);

    const isAdmin = isGovernor || user?.role === 'Admin' || user?.role === 'Manager';

    const getAuthHeaders = () => {
        const token = getAuthToken();
        return {
            'Content-Type': 'application/json',
            'x-auth-token': token,
            'Authorization': `Bearer ${token}`
        };
    };

    // Navigation Tabs: 'MY_PRODUCTS' | 'DIRECTORY'
    const [activeTab, setActiveTab] = useState('MY_PRODUCTS');
    const [selectedDirectoryMember, setSelectedDirectoryMember] = useState(null);
    const [directorySearch, setDirectorySearch] = useState('');
    const [targetMemberForModal, setTargetMemberForModal] = useState(null);

    // Contexts Data State
    const [myContexts, setMyContexts] = useState([]);
    const [allContexts, setAllContexts] = useState([]);
    const [complianceData, setComplianceData] = useState({ users: [], departments: [] });
    const [stats, setStats] = useState({ totalContexts: 0, approved: 0, pendingApproval: 0, rejected: 0, outdated: 0, products: [] });
    const [loading, setLoading] = useState(false);

    // Filters for Multi-Product Cards
    const [productFilter, setProductFilter] = useState('ALL');
    const [statusFilter, setStatusFilter] = useState('ALL');
    const [searchQuery, setSearchQuery] = useState('');
    const [currentPage, setCurrentPage] = useState(1);
    const itemsPerPage = 6;
    const [expandedCardId, setExpandedCardId] = useState(null);

    // Add / Edit Context Modal State
    const [editModalOpen, setEditModalOpen] = useState(false);
    const [editingContext, setEditingContext] = useState(null);
    const [formProductId, setFormProductId] = useState('BHIV');
    const [formCustomProductId, setFormCustomProductId] = useState('');
    const [formProductName, setFormProductName] = useState('');
    const [formContent, setFormContent] = useState('');
    const [formSummary, setFormSummary] = useState('');
    const [savingContext, setSavingContext] = useState(false);
    const [formError, setFormError] = useState(null);

    // Version History Modal State
    const [historyModalOpen, setHistoryModalOpen] = useState(false);
    const [historyContext, setHistoryContext] = useState(null);

    // Context Deletion / Withdrawal Modal State
    const [deleteModalOpen, setDeleteModalOpen] = useState(false);
    const [contextToDelete, setContextToDelete] = useState(null);
    const [deleteReason, setDeleteReason] = useState('');
    const [isDeleting, setIsDeleting] = useState(false);

    // Copied feedback helper
    const [copiedId, setCopiedId] = useState(null);
    const [copiedPrompt, setCopiedPrompt] = useState(false);
    const deepLinkAppliedRef = useRef('');

    const handleCopy = (text, id) => {
        if (!text) return;
        navigator.clipboard.writeText(text);
        setCopiedId(id);
        setTimeout(() => setCopiedId(null), 2000);
    };

    // Load sample template matching current product or fallback
    const handleLoadSampleText = () => {
        const effectiveId = (formProductId === 'CUSTOM' ? formCustomProductId : formProductId).trim().toUpperCase();
        const matched = SAMPLE_TEMPLATES.find(tpl => tpl.productId === effectiveId) || SAMPLE_TEMPLATES[0];
        handleLoadTemplate(matched);
    };

    // Copy AI Prompt for Agentic IDE
    const handleCopyAIPrompt = async (overrideId, overrideName) => {
        const targetId = overrideId || (formProductId === 'CUSTOM' ? formCustomProductId : formProductId);
        const targetName = overrideName || formProductName;
        const promptText = buildContextGenerationPrompt(targetId, targetName);

        let copied = false;
        try {
            if (navigator.clipboard && window.isSecureContext) {
                await navigator.clipboard.writeText(promptText);
                copied = true;
            }
        } catch {
            // fallback below
        }

        if (!copied) {
            try {
                const textArea = document.createElement("textarea");
                textArea.value = promptText;
                textArea.style.position = "fixed";
                textArea.style.left = "-999999px";
                textArea.style.top = "-999999px";
                document.body.appendChild(textArea);
                textArea.focus();
                textArea.select();
                copied = document.execCommand('copy');
                textArea.remove();
            } catch (err) {
                console.error("Clipboard copy failed:", err);
            }
        }

        setCopiedPrompt(true);
        setTimeout(() => setCopiedPrompt(false), 2000);

        toast({
            title: "Prompt copied! Paste it into your Agentic IDE.",
            variant: "success",
            duration: 4500
        });
    };

    // Fetch My Contexts & (for Admins) All Contexts + Directory Compliance
    const fetchContextData = useCallback(async () => {
        if (!user) return;
        setLoading(true);
        try {
            const headers = getAuthHeaders();
            const requests = [
                axios.get(`${API_URL}/knowledge/my-contexts`, { headers }),
                axios.get(`${API_URL}/knowledge/stats`, { headers }),
            ];
            if (isAdmin) {
                requests.push(
                    axios.get(`${API_URL}/knowledge/contexts?limit=100`, { headers }),
                    axios.get(`${API_URL}/knowledge/compliance`, { headers })
                );
            }

            const [myRes, statsRes, allRes, compRes] = await Promise.allSettled(requests);

            if (myRes?.status === 'fulfilled' && myRes.value.data?.contexts) {
                setMyContexts(myRes.value.data.contexts);
            }
            if (statsRes?.status === 'fulfilled' && statsRes.value.data?.stats) {
                setStats(statsRes.value.data.stats);
            }
            if (allRes?.status === 'fulfilled' && allRes.value.data?.items) {
                setAllContexts(allRes.value.data.items);
            } else if (!isAdmin) {
                setAllContexts([]);
            }
            if (compRes?.status === 'fulfilled' && compRes.value.data?.users) {
                setComplianceData(compRes.value.data);
            } else if (!isAdmin) {
                setComplianceData({ users: [], departments: [] });
            }
        } catch (err) {
            console.warn("Failed loading context data:", err.message);
        } finally {
            setLoading(false);
        }
    }, [isAdmin, user]);

    useEffect(() => {
        fetchContextData();
    }, [fetchContextData]);

    // WebSocket real-time subscription for instant synchronisation across multiple clients
    useEffect(() => {
        if (!socket) return;
        const onSync = () => {
            fetchContextData();
        };
        socket.on('knowledge:sync', onSync);
        socket.on('knowledge:context:created', onSync);
        socket.on('knowledge:context:updated', onSync);
        socket.on('knowledge:context:deleted', onSync);

        return () => {
            socket.off('knowledge:sync', onSync);
            socket.off('knowledge:context:created', onSync);
            socket.off('knowledge:context:updated', onSync);
            socket.off('knowledge:context:deleted', onSync);
        };
    }, [socket, fetchContextData]);

    // Active displayed contexts for the current view
    const targetContexts = useMemo(() => {
        if (selectedDirectoryMember && isAdmin) {
            const empId = (selectedDirectoryMember.canonicalEmployeeId || selectedDirectoryMember.employeeId || '').toUpperCase();
            return allContexts.filter(c => (c.employeeId || '').toUpperCase() === empId);
        }
        return myContexts;
    }, [myContexts, allContexts, selectedDirectoryMember, isAdmin]);

    // Scoped telemetry: Users always see only their own context counts; Admins see Global in Directory, Member in inspection, or Global/Personal cleanly
    const displayedStats = useMemo(() => {
        const computeFromList = (list) => {
            const items = Array.isArray(list) ? list : [];
            const active = items.filter((c) => {
                const st = String(c.status || 'ACTIVE').toUpperCase();
                return st === 'ACTIVE' || st === 'APPROVED' || st === 'PENDING_APPROVAL';
            }).length;
            const rejected = items.filter((c) => String(c.status || '').toUpperCase() === 'REJECTED').length;
            const products = Array.from(new Set(items.map((c) => (c.productId || '').toUpperCase()).filter(Boolean)));
            return {
                totalContexts: items.length,
                approved: active,
                pendingApproval: 0,
                rejected,
                products
            };
        };

        if (!isAdmin) {
            return computeFromList(myContexts);
        }
        if (selectedDirectoryMember) {
            return computeFromList(targetContexts);
        }
        if (activeTab === 'MY_PRODUCTS') {
            return computeFromList(myContexts);
        }
        return stats;
    }, [isAdmin, activeTab, selectedDirectoryMember, myContexts, targetContexts, stats]);

    // Dynamic product filter options combining standard products and user/member custom products
    const availableFilterProducts = useMemo(() => {
        const byId = new Map(STANDARD_PRODUCTS.map((p) => [p.id, p]));
        targetContexts.forEach((c) => {
            const id = (c.productId || '').trim().toUpperCase();
            if (id && !byId.has(id)) {
                byId.set(id, { id, name: c.productName || id });
            }
        });
        return Array.from(byId.values());
    }, [targetContexts]);

    // Filtered directory members
    const filteredDirectoryUsers = useMemo(() => {
        const users = complianceData.users || [];
        if (!directorySearch.trim()) return users;
        const q = directorySearch.toLowerCase().trim();
        return users.filter(u =>
            (u.name || '').toLowerCase().includes(q) ||
            (u.email || '').toLowerCase().includes(q) ||
            (u.canonicalEmployeeId || u.employeeId || '').toLowerCase().includes(q) ||
            (u.department || '').toLowerCase().includes(q)
        );
    }, [complianceData.users, directorySearch]);

    // Filter & Search
    const filteredContexts = useMemo(() => {
        let list = targetContexts;

        if (productFilter !== 'ALL') {
            list = list.filter(c => (c.productId || '').toUpperCase() === productFilter.toUpperCase());
        }

        if (statusFilter !== 'ALL') {
            list = list.filter(c => (c.status || '').toUpperCase() === statusFilter.toUpperCase());
        }

        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase().trim();
            list = list.filter(c =>
                (c.productId || '').toLowerCase().includes(q) ||
                (c.productName || '').toLowerCase().includes(q) ||
                (c.content || '').toLowerCase().includes(q) ||
                (c.summary || '').toLowerCase().includes(q) ||
                (c.employeeId || '').toLowerCase().includes(q)
            );
        }

        return list;
    }, [targetContexts, productFilter, statusFilter, searchQuery]);

    // Pagination
    const totalPages = Math.ceil(filteredContexts.length / itemsPerPage) || 1;
    const paginatedContexts = useMemo(() => {
        const start = (currentPage - 1) * itemsPerPage;
        return filteredContexts.slice(start, start + itemsPerPage);
    }, [filteredContexts, currentPage, itemsPerPage]);

    // Reset pagination on filter change
    useEffect(() => {
        setCurrentPage(1);
    }, [productFilter, statusFilter, searchQuery]);

    // Auto-open & prefill Add Context modal when redirected from Submit Task / product links
    useEffect(() => {
        const params = new URLSearchParams(location.search || '');
        const action = (params.get('action') || '').trim().toLowerCase();
        const urlProduct = (params.get('product') || '').trim().toUpperCase();
        if (action !== 'add' && !urlProduct) return;

        const key = `${location.search}|${Boolean(location.state?.prefillTaskContext)}`;
        if (deepLinkAppliedRef.current === key) return;
        deepLinkAppliedRef.current = key;

        const targetId = urlProduct || 'BHIV';
        if (urlProduct) {
            setProductFilter(urlProduct);
        }

        if (action === 'add') {
            const navTask = location.state?.prefillTaskContext;
            const taskInfo = navTask || {
                taskId: params.get('taskId') || '',
                taskTitle: params.get('taskTitle') || '',
            };
            const isStandard = STANDARD_PRODUCTS.some((p) => p.id === targetId);
            const draft = buildPrefilledContextDraft({
                productId: targetId,
                taskInfo,
                templates: SAMPLE_TEMPLATES,
            });

            setEditingContext(null);
            setTargetMemberForModal(selectedDirectoryMember || null);
            setFormProductId(isStandard ? targetId : 'CUSTOM');
            setFormCustomProductId(isStandard ? '' : targetId);
            setFormProductName(draft.displayName);
            setFormContent(draft.content);
            setFormSummary(draft.summary);
            setFormError(null);
            setEditModalOpen(true);
        }
    }, [location.search, location.state, selectedDirectoryMember]);

    // Open Add / Update Context Modal
    const handleOpenAddContext = (preselectedProductId = 'BHIV', targetMember = null) => {
        const cleanId = (preselectedProductId || 'BHIV').trim().toUpperCase();
        const isStandard = STANDARD_PRODUCTS.some(p => p.id === cleanId);
        const draft = buildPrefilledContextDraft({
            productId: cleanId,
            templates: SAMPLE_TEMPLATES,
        });
        setEditingContext(null);
        setTargetMemberForModal(targetMember || selectedDirectoryMember || null);
        setFormProductId(isStandard ? cleanId : 'CUSTOM');
        setFormCustomProductId(isStandard ? '' : cleanId);
        setFormProductName(draft.displayName);
        setFormContent('');
        setFormSummary('');
        setFormError(null);
        setEditModalOpen(true);
    };

    const handleOpenUpdateContext = (ctx) => {
        setEditingContext(ctx);
        setTargetMemberForModal(selectedDirectoryMember || null);
        const isStandard = STANDARD_PRODUCTS.some(p => p.id === ctx.productId);
        if (isStandard) {
            setFormProductId(ctx.productId);
            setFormCustomProductId('');
        } else {
            setFormProductId('CUSTOM');
            setFormCustomProductId(ctx.productId);
        }
        setFormProductName(ctx.productName || ctx.productId);
        setFormContent(ctx.content || '');
        setFormSummary(ctx.summary || '');
        setFormError(null);
        setEditModalOpen(true);
    };

    // Load sample template into modal
    const handleLoadTemplate = (tpl) => {
        const isStandard = STANDARD_PRODUCTS.some(p => p.id === tpl.productId);
        if (isStandard) {
            setFormProductId(tpl.productId);
            setFormCustomProductId('');
        } else {
            setFormProductId('CUSTOM');
            setFormCustomProductId(tpl.productId);
        }
        setFormProductName(tpl.productName);
        setFormContent(tpl.text);
        setFormSummary(tpl.text.substring(0, 250) + '...');
    };

    // Save / Submit Context to Backend
    const handleSaveContext = async (e) => {
        e.preventDefault();
        setFormError(null);

        const effectiveId = (formProductId === 'CUSTOM' ? formCustomProductId : formProductId).trim().toUpperCase();
        if (!effectiveId) {
            setFormError("Product ID is required.");
            return;
        }
        if (!formContent.trim()) {
            setFormError("Technical context content cannot be empty.");
            return;
        }

        setSavingContext(true);
        try {
            const payload = {
                productId: effectiveId,
                productName: formProductName.trim() || effectiveId,
                content: formContent.trim(),
                summary: formSummary.trim() || formContent.trim().substring(0, 300)
            };

            const targetMember = targetMemberForModal || selectedDirectoryMember;
            if (isAdmin && targetMember) {
                const targetEmpId = targetMember.canonicalEmployeeId || targetMember.employeeId;
                if (targetEmpId && targetEmpId !== 'N/A') {
                    payload.employeeId = targetEmpId;
                }
                if (targetMember._id || targetMember.id) {
                    payload.targetUserId = targetMember._id || targetMember.id;
                }
            }

            // If updating an existing context via ID or posting new
            let res;
            if (editingContext) {
                res = await axios.put(`${API_URL}/knowledge/contexts/${editingContext.contextId}`, payload, { headers: getAuthHeaders() });
            } else {
                res = await axios.post(`${API_URL}/knowledge/contexts`, payload, { headers: getAuthHeaders() });
            }

            if (res.data) {
                setEditModalOpen(false);
                setTargetMemberForModal(null);
                toast({
                    title: editingContext ? "Context Updated" : "Context Added",
                    description: `Product context for ${effectiveId} is now ACTIVE.`,
                    variant: "success"
                });
                await fetchContextData();
            }
        } catch (err) {
            setFormError(err.response?.data?.detail || err.response?.data?.error || "Failed to save product context.");
        } finally {
            setSavingContext(false);
        }
    };

    // Context Deletion & Withdrawal Action
    const handleOpenDeleteModal = (ctx) => {
        if (!ctx) return;
        setContextToDelete(ctx);
        setDeleteReason('');
        setDeleteModalOpen(true);
    };

    const handleConfirmDelete = async () => {
        if (!contextToDelete) return;
        setIsDeleting(true);
        try {
            const contextId = contextToDelete.contextId || contextToDelete._id;
            await axios.delete(
                `${API_URL}/knowledge/contexts/${contextId}`,
                {
                    headers: getAuthHeaders(),
                    data: { reason: deleteReason || "Withdrawn from Knowledge Admin" }
                }
            );

            toast({
                title: "Context Withdrawn",
                description: `Product context for ${contextToDelete.productId} (${contextToDelete.version}) has been withdrawn and soft-deleted.`,
                variant: "default"
            });

            setDeleteModalOpen(false);
            setContextToDelete(null);
            setDeleteReason('');
            await fetchContextData();
        } catch (err) {
            const errMsg = err.response?.data?.error || err.response?.data?.detail || err.message || "Failed to delete context";
            toast({
                title: "Deletion Failed",
                description: errMsg,
                variant: "destructive"
            });
        } finally {
            setIsDeleting(false);
        }
    };

    // Status Badge Component
    const renderStatusBadge = (status) => {
        switch (status) {
            case 'ACTIVE':
            case 'APPROVED':
                return (
                    <Badge variant="outline" className="bg-emerald-500/10 text-emerald-500 border-emerald-500/30 gap-1 font-semibold text-xs py-0.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        ACTIVE
                    </Badge>
                );
            case 'PENDING_APPROVAL':
                return (
                    <Badge variant="outline" className="bg-emerald-500/10 text-emerald-500 border-emerald-500/30 gap-1 font-semibold text-xs py-0.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        ACTIVE
                    </Badge>
                );
            case 'REJECTED':
                return (
                    <Badge variant="outline" className="bg-rose-500/10 text-rose-500 border-rose-500/30 gap-1 font-semibold text-xs py-0.5">
                        <XCircle className="w-3.5 h-3.5" />
                        REJECTED
                    </Badge>
                );
            case 'OUTDATED':
                return (
                    <Badge variant="outline" className="bg-slate-500/10 text-slate-400 border-slate-500/30 gap-1 font-semibold text-xs py-0.5">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        OUTDATED
                    </Badge>
                );
            default:
                return (
                    <Badge variant="outline" className="bg-sky-500/10 text-sky-400 border-sky-500/30 gap-1 font-semibold text-xs py-0.5">
                        {status || 'ACTIVE'}
                    </Badge>
                );
        }
    };

    return (
        <div className="min-h-screen bg-background text-foreground p-4 sm:p-6 lg:p-8 space-y-6 max-w-7xl mx-auto">
            
            {/* Top Navigation Bar */}
            <div className="rounded-2xl border border-border/70 bg-card/90 backdrop-blur-sm p-4 sm:p-5 shadow-sm flex flex-col xl:flex-row items-start xl:items-center justify-between gap-4">
                <div className="flex items-start sm:items-center gap-3.5 min-w-0">
                    <div className="h-11 w-11 rounded-xl bg-emerald-500/12 text-emerald-500 border border-emerald-500/30 flex items-center justify-center shrink-0">
                        <Database className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                        <div className="flex items-center gap-2.5 flex-wrap">
                            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
                                Knowledge Admin
                            </h1>
                            <Badge variant="outline" className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 text-[10px] font-mono gap-1.5 py-0.5 px-2 whitespace-nowrap">
                                <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                LIVE SYNC
                            </Badge>
                            {!isAdmin && (
                                <Badge variant="outline" className="bg-sky-500/10 text-sky-600 dark:text-sky-300 border-sky-500/30 text-[10px] font-semibold py-0.5 px-2 whitespace-nowrap">
                                    My Contexts Only
                                </Badge>
                            )}
                        </div>
                        <p className="text-xs sm:text-sm text-muted-foreground mt-1">
                            Multi-product grounding specifications, version lineage, and real-time Parikshak context synchronization.
                        </p>
                    </div>
                </div>

                <div className="flex items-center gap-2.5 flex-wrap sm:flex-nowrap justify-start xl:justify-end w-full xl:w-auto shrink-0">
                    {/* Role-based Tab Switching (Admins get both tabs; Users only see their personal contexts) */}
                    {isAdmin && (
                        <div className="inline-flex items-center bg-muted/50 p-1 rounded-xl border border-border/70 shrink-0">
                            <button
                                type="button"
                                onClick={() => { setSelectedDirectoryMember(null); setActiveTab('MY_PRODUCTS'); }}
                                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                                    activeTab === 'MY_PRODUCTS' && !selectedDirectoryMember
                                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/35 shadow-sm' 
                                        : 'text-muted-foreground hover:text-foreground border border-transparent'
                                }`}
                            >
                                My Product Contexts
                            </button>

                            <button
                                type="button"
                                onClick={() => { setSelectedDirectoryMember(null); setActiveTab('DIRECTORY'); }}
                                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                                    activeTab === 'DIRECTORY' && !selectedDirectoryMember
                                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border border-emerald-500/35 shadow-sm' 
                                        : 'text-muted-foreground hover:text-foreground border border-transparent'
                                }`}
                            >
                                All Members Directory
                            </button>
                        </div>
                    )}

                    <Button 
                        type="button"
                        variant="outline" 
                        size="sm" 
                        onClick={fetchContextData}
                        disabled={loading}
                        className="h-9 px-3.5 gap-1.5 text-xs font-medium rounded-xl border-border/80 bg-background/70 hover:bg-muted text-foreground hover:scale-100 whitespace-nowrap shrink-0"
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-emerald-500' : ''}`} />
                        <span>{loading ? 'Syncing...' : 'Sync'}</span>
                    </Button>
                </div>
            </div>

            {/* Scoped Telemetry Metrics */}
            <div className="grid gap-3 grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
                {[
                    {
                        key: 'ALL',
                        label: 'Total Contexts',
                        count: displayedStats.totalContexts,
                        icon: Database,
                        color: 'text-foreground',
                        iconBg: 'bg-sky-500/12 text-sky-500 border-sky-500/25',
                        active: 'border-emerald-500/60 bg-emerald-500/[0.07] ring-1 ring-emerald-500/25',
                        clickable: activeTab === 'MY_PRODUCTS' || Boolean(selectedDirectoryMember)
                    },
                    {
                        key: 'ACTIVE',
                        label: 'Active / Ready',
                        count: displayedStats.approved,
                        icon: CheckCircle2,
                        color: 'text-emerald-500',
                        iconBg: 'bg-emerald-500/12 text-emerald-500 border-emerald-500/25',
                        active: 'border-emerald-500/60 bg-emerald-500/[0.07] ring-1 ring-emerald-500/25',
                        clickable: activeTab === 'MY_PRODUCTS' || Boolean(selectedDirectoryMember)
                    },
                    {
                        key: 'PENDING_APPROVAL',
                        label: 'Pending Review',
                        count: displayedStats.pendingApproval,
                        icon: Clock,
                        color: 'text-amber-500',
                        iconBg: 'bg-amber-500/12 text-amber-500 border-amber-500/25',
                        active: 'border-amber-500/60 bg-amber-500/[0.07] ring-1 ring-amber-500/25',
                        clickable: false
                    },
                    {
                        key: 'REJECTED',
                        label: 'Rejected',
                        count: displayedStats.rejected,
                        icon: XCircle,
                        color: 'text-rose-500',
                        iconBg: 'bg-rose-500/12 text-rose-500 border-rose-500/25',
                        active: 'border-rose-500/60 bg-rose-500/[0.07] ring-1 ring-rose-500/25',
                        clickable: false
                    },
                    {
                        key: 'PRODUCTS',
                        label: 'Products Covered',
                        count: displayedStats.products?.length || 0,
                        icon: Layers,
                        color: 'text-foreground',
                        iconBg: 'bg-purple-500/12 text-purple-500 border-purple-500/25',
                        active: 'border-purple-500/60 bg-purple-500/[0.07] ring-1 ring-purple-500/25',
                        clickable: false,
                        spanFullOnMobile: true
                    }
                ].map((tile) => {
                    const Icon = tile.icon;
                    const isSelected = tile.clickable && statusFilter === tile.key;
                    return (
                        <button
                            type="button"
                            key={tile.key}
                            onClick={() => {
                                if (tile.clickable) setStatusFilter(tile.key);
                            }}
                            className={`text-left rounded-2xl border p-3.5 lg:p-3 xl:p-4 flex flex-col justify-between gap-2.5 transition-all duration-200 overflow-hidden ${
                                tile.spanFullOnMobile ? 'col-span-2 sm:col-span-1' : ''
                            } ${tile.clickable ? 'cursor-pointer' : 'cursor-default'} ${
                                isSelected
                                    ? `${tile.active} shadow-sm`
                                    : 'border-border/70 bg-card/85 hover:border-border hover:bg-card'
                            }`}
                        >
                            <div className="flex items-center justify-between gap-1.5 w-full min-w-0">
                                <span className="text-[10px] xl:text-[11px] font-semibold uppercase tracking-normal xl:tracking-wide text-muted-foreground whitespace-nowrap">
                                    {tile.label}
                                </span>
                                <div className={`h-6 w-6 xl:h-7 xl:w-7 rounded-lg border flex items-center justify-center shrink-0 ${tile.iconBg}`}>
                                    <Icon className="h-3 w-3 xl:h-3.5 xl:w-3.5" />
                                </div>
                            </div>
                            <p className={`text-2xl font-bold tabular-nums leading-none ${tile.color}`}>
                                {tile.count}
                            </p>
                        </button>
                    );
                })}
            </div>

            {/* Back Button if Inspecting a Directory Member */}
            {selectedDirectoryMember && (
                <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                    <div className="flex items-center gap-2">
                        <Eye className="w-4 h-4 shrink-0" />
                        <span>
                            Inspecting multi-product contexts for <strong>{selectedDirectoryMember.name}</strong> ({selectedDirectoryMember.canonicalEmployeeId || selectedDirectoryMember.employeeId}).
                        </span>
                    </div>
                    <Button 
                        type="button"
                        variant="outline" 
                        size="sm" 
                        onClick={() => setSelectedDirectoryMember(null)}
                        className="h-8 text-xs border-emerald-500/35 bg-background/70 hover:bg-muted text-foreground hover:scale-100"
                    >
                        ← Return to Directory
                    </Button>
                </div>
            )}

            {/* ========================================================================= */}
            {/* VIEW 1: MULTI-PRODUCT CARDS (MY PRODUCTS or INSPECTED MEMBER)            */}
            {/* ========================================================================= */}
            {(activeTab === 'MY_PRODUCTS' || selectedDirectoryMember) && (
                <div className="space-y-5">

                    {/* Filter, Search & Add Context Toolbar */}
                    <div className="rounded-2xl border border-border/70 bg-card/85 backdrop-blur-sm p-3.5 shadow-sm flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5 flex-1 flex-wrap">
                            <div className="relative flex-1 min-w-[220px]">
                                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                                <Input
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder="Search product name, ID, or specification..."
                                    className="pl-9 h-9 text-xs bg-background/70 border-border/70 rounded-xl focus-visible:ring-emerald-500/40"
                                />
                            </div>

                            <Select value={productFilter} onValueChange={setProductFilter}>
                                <SelectTrigger className="w-[165px] h-9 text-xs bg-background/70 border-border/70 rounded-xl">
                                    <SelectValue placeholder="All Products" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="ALL">All Products</SelectItem>
                                    {availableFilterProducts.map(p => (
                                        <SelectItem key={p.id} value={p.id}>{p.id}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>

                            <Select value={statusFilter} onValueChange={setStatusFilter}>
                                <SelectTrigger className="w-[155px] h-9 text-xs bg-background/70 border-border/70 rounded-xl">
                                    <SelectValue placeholder="All Statuses" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="ALL">All Statuses</SelectItem>
                                    <SelectItem value="ACTIVE">Active</SelectItem>
                                    <SelectItem value="APPROVED">Approved</SelectItem>
                                    <SelectItem value="OUTDATED">Outdated</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>

                        {(!selectedDirectoryMember || isAdmin) && (
                            <div className="flex items-center gap-2 shrink-0">
                                <TooltipProvider>
                                    <Tooltip>
                                        <TooltipTrigger asChild>
                                            <Button
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() => handleCopyAIPrompt(productFilter !== 'ALL' ? productFilter : undefined)}
                                                className="h-9 px-3.5 gap-1.5 text-xs font-medium rounded-xl border-border/80 bg-background/70 hover:bg-muted text-foreground hover:scale-100 whitespace-nowrap"
                                                title="Copy prompt for Agentic IDE"
                                            >
                                                {copiedPrompt ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                                                <span>Copy AI Prompt</span>
                                            </Button>
                                        </TooltipTrigger>
                                        <TooltipContent side="top" className="text-xs max-w-xs">
                                            Copy prompt to analyze workspace and generate product context in your Agentic IDE
                                        </TooltipContent>
                                    </Tooltip>
                                </TooltipProvider>

                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleOpenAddContext(productFilter !== 'ALL' ? productFilter : 'BHIV', selectedDirectoryMember)}
                                    className="h-9 px-4 gap-1.5 text-xs font-semibold rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white hover:text-white border border-emerald-500/70 shadow-sm hover:scale-100 whitespace-nowrap"
                                >
                                    <Plus className="w-4 h-4" />
                                    <span>Add Context</span>
                                </Button>
                            </div>
                        )}
                    </div>

                    {/* Product Cards Grid */}
                    {paginatedContexts.length === 0 ? (
                        <Card className="border-dashed border-2 border-border/80 p-12 text-center bg-card/60 rounded-2xl">
                            <div className="w-12 h-12 rounded-full bg-muted mx-auto flex items-center justify-center text-muted-foreground mb-3">
                                <BookOpen className="w-6 h-6" />
                            </div>
                            <h3 className="text-base font-bold text-foreground">No Product Contexts Found</h3>
                            <p className="text-xs text-muted-foreground max-w-md mx-auto mt-1 mb-4">
                                {searchQuery || productFilter !== 'ALL' || statusFilter !== 'ALL'
                                    ? "No contexts matched your search filters. Try clearing filters to see all assigned products."
                                    : "You have not registered contexts for any product yet. Register your technical context to ground Parikshak task evaluations."}
                            </p>
                            {(!selectedDirectoryMember || isAdmin) && (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => handleOpenAddContext('BHIV', selectedDirectoryMember)}
                                    className="gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-500 text-white hover:text-white border-emerald-500/70 rounded-xl hover:scale-100"
                                >
                                    <Plus className="w-3.5 h-3.5" />
                                    {selectedDirectoryMember ? `Add Context for ${selectedDirectoryMember.name}` : 'Add Your First Product Context'}
                                </Button>
                            )}
                        </Card>
                    ) : (
                        <div className={`grid gap-5 ${paginatedContexts.length === 1 ? 'grid-cols-1 max-w-4xl' : 'grid-cols-1 xl:grid-cols-2'}`}>
                            {paginatedContexts.map((ctx) => {
                                const cardKey = ctx.contextId || ctx._id;
                                const isExpanded = expandedCardId === cardKey;
                                return (
                                    <Card
                                        key={cardKey}
                                        className="border border-border/70 bg-card/90 backdrop-blur-sm rounded-2xl flex flex-col justify-between shadow-sm hover:border-emerald-500/45 transition-all overflow-hidden"
                                    >
                                        <div className="h-1 w-full bg-gradient-to-r from-emerald-500/80 via-teal-400/50 to-transparent" />
                                        <CardHeader className="px-5 py-4 border-b border-border/60 bg-muted/25">
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="flex items-start gap-3 min-w-0 flex-1">
                                                    <div className="p-2 rounded-lg bg-emerald-500/12 border border-emerald-500/25 text-emerald-500 shrink-0 mt-0.5">
                                                        <Layers className="w-4 h-4" />
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <div className="flex items-center gap-2 flex-wrap">
                                                            <span className="font-bold text-base tracking-tight text-foreground">{ctx.productId}</span>
                                                            <Badge variant="outline" className="text-[11px] font-mono py-0.5 px-2 bg-emerald-500/12 text-emerald-600 dark:text-emerald-300 border-emerald-500/30">
                                                                {ctx.version || 'v1.0'}
                                                            </Badge>
                                                        </div>
                                                        <h4 className="text-xs text-muted-foreground font-medium mt-1 truncate">
                                                            {ctx.productName || ctx.productId}
                                                        </h4>
                                                    </div>
                                                </div>
                                                <div className="shrink-0">{renderStatusBadge(ctx.status)}</div>
                                            </div>
                                        </CardHeader>

                                        <CardContent className="px-5 py-4 space-y-3.5 flex-1 text-xs">
                                            {(ctx.status === 'ACTIVE' || ctx.status === 'APPROVED') && (
                                                <div className="px-3.5 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 flex items-center justify-between gap-2 text-[11px] font-medium">
                                                    <span className="flex items-center gap-1.5">
                                                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                                        Active &amp; Ready for Parikshak
                                                    </span>
                                                    <span className="text-muted-foreground font-mono shrink-0">
                                                        Updated {ctx.updatedAt ? new Date(ctx.updatedAt).toLocaleDateString() : 'Active'}
                                                    </span>
                                                </div>
                                            )}

                                            {ctx.summary && (
                                                <div className="px-3 py-2 rounded-lg bg-muted/35 border border-border/60 text-[11px] text-foreground/85 leading-relaxed">
                                                    <span className="text-muted-foreground font-semibold mr-1.5">Summary:</span>
                                                    {ctx.summary}
                                                </div>
                                            )}

                                            <div className="space-y-2">
                                                <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground font-medium">
                                                    <div className="flex items-center gap-2">
                                                        <span className="uppercase tracking-wider text-[10px] font-semibold">
                                                            Grounding Specification
                                                        </span>
                                                        <span className="text-[10px] font-mono">
                                                            ({(ctx.content || '').length} chars)
                                                        </span>
                                                    </div>
                                                    <div className="flex items-center gap-1.5">
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="ghost"
                                                            onClick={() => setExpandedCardId(isExpanded ? null : cardKey)}
                                                            className="h-7 text-[11px] gap-1 px-2 text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg hover:scale-100"
                                                        >
                                                            <Eye className="w-3 h-3" />
                                                            {isExpanded ? 'Compact' : 'Expand'}
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="ghost"
                                                            onClick={() => handleCopy(ctx.content, ctx.contextId)}
                                                            className="h-7 text-[11px] gap-1 px-2 text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg hover:scale-100"
                                                        >
                                                            {copiedId === ctx.contextId ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                                                            {copiedId === ctx.contextId ? 'Copied' : 'Copy'}
                                                        </Button>
                                                    </div>
                                                </div>
                                                <div
                                                    className={`p-3.5 rounded-xl bg-muted/45 dark:bg-zinc-950/75 border border-border/70 text-[12px] text-foreground/90 font-mono leading-relaxed overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words custom-scrollbar transition-all ${
                                                        isExpanded ? 'max-h-[420px]' : 'max-h-52'
                                                    }`}
                                                >
                                                    {ctx.content}
                                                </div>
                                            </div>

                                            <div className="text-[11px] text-muted-foreground flex items-center justify-between pt-1.5 border-t border-border/50">
                                                <span>Submitted: {ctx.submittedAt ? new Date(ctx.submittedAt).toLocaleDateString() : 'Recent'}</span>
                                                <span className="font-mono">Versions: {ctx.versionHistory?.length || 1}</span>
                                            </div>
                                        </CardContent>

                                        <CardFooter className="px-5 py-3 border-t border-border/60 bg-muted/20 flex flex-wrap items-center justify-between gap-2">
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                onClick={() => { setHistoryContext(ctx); setHistoryModalOpen(true); }}
                                                className="h-8 px-2.5 text-xs gap-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-lg hover:scale-100 shrink-0"
                                            >
                                                <History className="w-3.5 h-3.5" />
                                                History ({ctx.versionHistory?.length || 1})
                                            </Button>

                                            <div className="flex items-center gap-2 shrink-0">
                                                {(!selectedDirectoryMember || isAdmin) && (
                                                    <>
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="outline"
                                                            onClick={() => handleOpenUpdateContext(ctx)}
                                                            className="h-8 px-3 text-xs gap-1.5 border-border/80 bg-background/70 hover:bg-muted text-foreground rounded-lg hover:scale-100"
                                                        >
                                                            <Edit3 className="w-3.5 h-3.5" />
                                                            Update
                                                        </Button>
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="ghost"
                                                            onClick={() => handleOpenDeleteModal(ctx)}
                                                            className="h-8 px-3 text-xs gap-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30 font-medium rounded-lg hover:scale-100"
                                                            title="Delete / Withdraw Context"
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5" />
                                                            Delete
                                                        </Button>
                                                    </>
                                                )}
                                            </div>
                                        </CardFooter>
                                    </Card>
                                );
                            })}
                        </div>
                    )}

                    {/* Pagination Controls */}
                    {totalPages > 1 && (
                        <div className="flex items-center justify-between text-xs text-muted-foreground pt-4 border-t border-border">
                            <span>Showing {paginatedContexts.length} of {filteredContexts.length} product contexts</span>
                            <div className="flex items-center gap-1.5">
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                                    disabled={currentPage === 1}
                                    className="h-8 text-xs hover:scale-100"
                                >
                                    Previous
                                </Button>
                                <span className="px-2 font-mono">
                                    Page {currentPage} of {totalPages}
                                </span>
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                                    disabled={currentPage === totalPages}
                                    className="h-8 text-xs hover:scale-100"
                                >
                                    Next
                                </Button>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* ========================================================================= */}
            {/* VIEW 2: GLOBAL ALL-MEMBERS DIRECTORY (ADMIN OVERVIEW & FULL CRUD)         */}
            {/* ========================================================================= */}
            {isAdmin && activeTab === 'DIRECTORY' && !selectedDirectoryMember && (
                <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                            <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
                                <Users className="w-5 h-5 text-emerald-500" />
                                All Members Directory
                                <Badge variant="outline" className="text-[10px] font-mono border-border/70 text-muted-foreground">
                                    {filteredDirectoryUsers.length}
                                </Badge>
                            </h2>
                            <p className="text-xs text-muted-foreground mt-0.5">
                                Lists every employee, their Parikshak context status, product IDs, and direct CRUD controls.
                            </p>
                        </div>
                        <div className="relative w-full sm:w-72">
                            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                            <Input
                                value={directorySearch}
                                onChange={(e) => setDirectorySearch(e.target.value)}
                                placeholder="Search employee name, ID, email..."
                                className="pl-9 h-9 text-xs bg-card/80 border-border/70 rounded-xl"
                            />
                        </div>
                    </div>

                    <Card className="border border-border/70 bg-card/90 rounded-2xl shadow-sm overflow-hidden">
                        <div className="overflow-x-auto">
                            <table className="w-full text-xs text-left border-collapse">
                                <thead className="bg-muted/45 text-muted-foreground border-b border-border/70 text-[11px] uppercase tracking-wider font-semibold">
                                    <tr>
                                        <th className="px-4 py-3 whitespace-nowrap">Employee ID</th>
                                        <th className="px-4 py-3 whitespace-nowrap">Employee Name</th>
                                        <th className="px-4 py-3 whitespace-nowrap">Department</th>
                                        <th className="px-4 py-3 whitespace-nowrap">Has Context</th>
                                        <th className="px-4 py-3 whitespace-nowrap">Product IDs</th>
                                        <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-border/60">
                                    {filteredDirectoryUsers.length === 0 ? (
                                        <tr>
                                            <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground text-xs">
                                                No employees matched your search query.
                                            </td>
                                        </tr>
                                    ) : (
                                        filteredDirectoryUsers.map((u) => {
                                            const count = u.contextCount || 0;
                                            const prods = u.contextsByProduct ? Object.keys(u.contextsByProduct) : [];
                                            return (
                                                <tr key={u.id || u.employeeId} className="hover:bg-muted/30 transition-colors">
                                                    <td className="px-4 py-3 font-mono font-bold text-foreground whitespace-nowrap">
                                                        {u.canonicalEmployeeId || u.employeeId}
                                                    </td>
                                                    <td className="px-4 py-3 min-w-[180px]">
                                                        <div className="font-semibold text-foreground">{u.name}</div>
                                                        {u.email && <div className="text-[11px] text-muted-foreground">{u.email}</div>}
                                                    </td>
                                                    <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                                                        {u.department || "General"}
                                                    </td>
                                                    <td className="px-4 py-3 whitespace-nowrap">
                                                        {count > 0 ? (
                                                            <Badge variant="outline" className="bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 text-[10px] font-semibold">
                                                                Yes ({count})
                                                            </Badge>
                                                        ) : (
                                                            <Badge variant="outline" className="bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/30 text-[10px] font-semibold">
                                                                Missing
                                                            </Badge>
                                                        )}
                                                    </td>
                                                    <td className="px-4 py-3">
                                                        <div className="flex items-center gap-1.5 flex-wrap max-w-[260px]">
                                                            {prods.length > 0 ? (
                                                                prods.map(p => (
                                                                    <Badge key={p} variant="outline" className="text-[10px] py-0.5 px-2 font-mono bg-sky-500/10 text-sky-600 dark:text-sky-300 border-sky-500/30">
                                                                        {p}
                                                                    </Badge>
                                                                ))
                                                            ) : (
                                                                <span className="text-muted-foreground italic text-[11px]">None</span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="px-4 py-3 text-right whitespace-nowrap">
                                                        <div className="inline-flex items-center justify-end gap-2">
                                                            <Button
                                                                type="button"
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={() => handleOpenAddContext('BHIV', u)}
                                                                className="h-7 px-2.5 text-[11px] font-semibold gap-1 bg-emerald-600 hover:bg-emerald-500 text-white hover:text-white border border-emerald-500/70 rounded-lg hover:scale-100 shrink-0"
                                                            >
                                                                <Plus className="w-3.5 h-3.5" />
                                                                <span>Add</span>
                                                            </Button>
                                                            <Button
                                                                type="button"
                                                                size="sm"
                                                                variant="outline"
                                                                onClick={() => setSelectedDirectoryMember(u)}
                                                                className="h-7 px-2.5 text-[11px] font-medium gap-1 border-border/80 bg-background/80 hover:bg-muted text-foreground rounded-lg hover:scale-100 shrink-0"
                                                            >
                                                                <Eye className="w-3.5 h-3.5" />
                                                                <span>Manage ({count})</span>
                                                            </Button>
                                                        </div>
                                                    </td>
                                                </tr>
                                            );
                                        })
                                    )}
                                </tbody>
                            </table>
                        </div>
                    </Card>
                </div>
            )}

            {/* ========================================================================= */}
            {/* MODAL 1: ADD / UPDATE CONTEXT DIALOG                                      */}
            {/* ========================================================================= */}
            <Dialog open={editModalOpen} onOpenChange={setEditModalOpen}>
                <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2 text-base font-bold">
                            <FileText className="w-4 h-4 text-primary" />
                            {editingContext
                                ? `Update Context for ${editingContext.productId}`
                                : targetMemberForModal
                                ? `Add Product Context for ${targetMemberForModal.name}`
                                : "Register New Product Context"}
                        </DialogTitle>
                        <DialogDescription className="text-xs">
                            {editingContext 
                                ? "Updating this specification will increment the version and immediately set it to ACTIVE."
                                : "Add authoritative technical grounding for an authorized product (activated immediately)."}
                        </DialogDescription>
                    </DialogHeader>

                    <form onSubmit={handleSaveContext} className="space-y-4 py-2 text-xs">
                        {formError && (
                            <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-500 text-xs flex items-center gap-2">
                                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                                <span>{formError}</span>
                            </div>
                        )}

                        {/* Template Quick Loader & AI Generation Prompt Actions */}
                        <div className="space-y-2 p-2.5 rounded-lg bg-muted/30 border border-border/60">
                            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
                                <Label className="text-[11px] font-semibold text-muted-foreground flex items-center gap-1.5">
                                    <Sparkles className="w-3.5 h-3.5 text-primary" />
                                    <span>Grounding Specification Tools</span>
                                </Label>
                                <div className="flex items-center gap-2">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={handleLoadSampleText}
                                        className="h-7 text-[11px] gap-1.5 px-2.5 font-medium border-border hover:bg-muted/60 hover:scale-100"
                                        title="Load sample template text into the specification field"
                                    >
                                        <FileText className="w-3.5 h-3.5" />
                                        Load Sample Text
                                    </Button>
                                    <TooltipProvider>
                                        <Tooltip>
                                            <TooltipTrigger asChild>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => handleCopyAIPrompt()}
                                                    className="h-7 text-[11px] gap-1.5 px-2.5 font-semibold bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-300 border-emerald-500/30 transition-all hover:scale-100"
                                                    title="Copy context generation prompt for your Agentic IDE"
                                                >
                                                    {copiedPrompt ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                                                    Copy AI Prompt
                                                </Button>
                                            </TooltipTrigger>
                                            <TooltipContent side="top" className="text-xs max-w-xs">
                                                Copy predefined prompt with selected product details for your Agentic IDE
                                            </TooltipContent>
                                        </Tooltip>
                                    </TooltipProvider>
                                </div>
                            </div>
                            <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                                <span className="text-[10px] text-muted-foreground mr-1">Quick Templates:</span>
                                {SAMPLE_TEMPLATES.map(tpl => (
                                    <button
                                        key={tpl.id}
                                        type="button"
                                        onClick={() => handleLoadTemplate(tpl)}
                                        className="text-[10px] px-2 py-0.5 rounded bg-background/80 hover:bg-primary/20 hover:text-primary transition-colors border border-border"
                                    >
                                        + {tpl.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Product Selection */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="space-y-1">
                                <Label className="text-xs font-semibold">Product ID</Label>
                                <Select 
                                    value={formProductId} 
                                    onValueChange={(val) => {
                                        setFormProductId(val);
                                        const match = STANDARD_PRODUCTS.find(p => p.id === val);
                                        if (match) setFormProductName(match.name);
                                    }}
                                    disabled={Boolean(editingContext)}
                                >
                                    <SelectTrigger className="h-9 text-xs">
                                        <SelectValue placeholder="Select product" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {STANDARD_PRODUCTS.map(p => (
                                            <SelectItem key={p.id} value={p.id}>{p.id} — {p.name}</SelectItem>
                                        ))}
                                        <SelectItem value="CUSTOM">Custom Product ID...</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>

                            {formProductId === 'CUSTOM' && (
                                <div className="space-y-1">
                                    <Label className="text-xs font-semibold">Custom Product Code</Label>
                                    <Input
                                        value={formCustomProductId}
                                        onChange={(e) => setFormCustomProductId(e.target.value)}
                                        placeholder="e.g. SANSKAR, PRAVESH"
                                        className="h-9 text-xs uppercase"
                                        required
                                        disabled={Boolean(editingContext)}
                                    />
                                </div>
                            )}

                            <div className="space-y-1">
                                <Label className="text-xs font-semibold">Product Display Name</Label>
                                <Input
                                    value={formProductName}
                                    onChange={(e) => setFormProductName(e.target.value)}
                                    placeholder="e.g. BHIV Enterprise OS"
                                    className="h-9 text-xs"
                                    required
                                />
                            </div>
                        </div>

                        {/* Context Content */}
                        <div className="space-y-1">
                            <div className="flex items-center justify-between flex-wrap gap-2">
                                <Label className="text-xs font-semibold">Technical Grounding Specification (Full Context)</Label>
                                <div className="flex items-center gap-2">
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        onClick={handleLoadSampleText}
                                        className="h-6 text-[10px] gap-1 px-1.5 text-muted-foreground hover:text-foreground hover:scale-100"
                                        title="Load sample template text into the specification field"
                                    >
                                        <FileText className="w-3 h-3" />
                                        Load Sample Text
                                    </Button>
                                    <TooltipProvider>
                                        <Tooltip>
                                            <TooltipTrigger asChild>
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="sm"
                                                    onClick={() => handleCopyAIPrompt()}
                                                    className="h-6 text-[10px] gap-1 px-1.5 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 font-medium hover:scale-100"
                                                    title="Copy context generation prompt for your Agentic IDE"
                                                >
                                                    {copiedPrompt ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                                                    Copy AI Prompt
                                                </Button>
                                            </TooltipTrigger>
                                            <TooltipContent side="top" className="text-xs max-w-xs">
                                                Copy predefined prompt with selected product details for your Agentic IDE
                                            </TooltipContent>
                                        </Tooltip>
                                    </TooltipProvider>
                                    <span className="text-[10px] text-muted-foreground font-mono">{formContent.length} chars</span>
                                </div>
                            </div>
                            <Textarea
                                value={formContent}
                                onChange={(e) => setFormContent(e.target.value)}
                                placeholder="Enter detailed technical architecture, deliverables, contracts, APIs, and grading rubrics..."
                                className="min-h-[160px] text-xs font-mono leading-relaxed"
                                required
                            />
                        </div>

                        {/* Summary */}
                        <div className="space-y-1">
                            <Label className="text-xs font-semibold">Concise Executive Summary</Label>
                            <Input
                                value={formSummary}
                                onChange={(e) => setFormSummary(e.target.value)}
                                placeholder="Brief 1-2 sentence overview for telemetry..."
                                className="h-9 text-xs"
                            />
                        </div>

                        <DialogFooter className="pt-2">
                            <Button
                                type="button"
                                variant="outline"
                                onClick={() => setEditModalOpen(false)}
                                className="h-9 text-xs"
                            >
                                Cancel
                            </Button>
                            <Button
                                type="submit"
                                disabled={savingContext}
                                className="h-9 text-xs font-semibold bg-primary text-primary-foreground"
                            >
                                {savingContext ? "Saving..." : (editingContext ? "Save & Advance Version" : "Register Context")}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>

            {/* ========================================================================= */}
            {/* MODAL 2: VERSION HISTORY DIALOG                                           */}
            {/* ========================================================================= */}
            <Dialog open={historyModalOpen} onOpenChange={setHistoryModalOpen}>
                <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2 text-base font-bold">
                            <History className="w-4 h-4 text-primary" />
                            Version History — {historyContext?.productId}
                        </DialogTitle>
                        <DialogDescription className="text-xs">
                            Audit trail of all registered and approved versions for this product specification.
                        </DialogDescription>
                    </DialogHeader>

                    <div className="space-y-3 py-2 text-xs">
                        {(!historyContext?.versionHistory || historyContext.versionHistory.length === 0) ? (
                            <p className="text-muted-foreground italic text-center py-4">No historical revisions recorded.</p>
                        ) : (
                            historyContext.versionHistory.slice().reverse().map((hist, idx) => (
                                <div key={idx} className="p-3 rounded-xl bg-muted/40 border border-border space-y-2">
                                    <div className="flex items-center justify-between text-xs">
                                        <div className="flex items-center gap-2">
                                            <Badge variant="outline" className="font-mono text-xs font-bold text-primary">
                                                {hist.version || `v${idx + 1}.0`}
                                            </Badge>
                                            {hist.approvedBy && (
                                                <Badge variant="outline" className="bg-emerald-500/10 text-emerald-500 border-emerald-500/30 text-[10px]">
                                                    ✓ Approved by {hist.approvedBy}
                                                </Badge>
                                            )}
                                        </div>
                                        <span className="text-[11px] text-muted-foreground font-mono">
                                            {hist.timestamp ? new Date(hist.timestamp).toLocaleString() : 'Logged'}
                                        </span>
                                    </div>
                                    <p className="text-[11px] font-mono text-foreground/90 bg-background/80 p-2.5 rounded-lg border border-border/60 whitespace-pre-wrap max-h-36 overflow-y-auto">
                                        {hist.content}
                                    </p>
                                </div>
                            ))
                        )}
                    </div>
                </DialogContent>
            </Dialog>

            {/* ========================================================================= */}
            {/* MODAL 4: CONTEXT DELETION & WITHDRAWAL CONFIRMATION DIALOG                */}
            {/* ========================================================================= */}
            <Dialog open={deleteModalOpen} onOpenChange={setDeleteModalOpen}>
                <DialogContent className="max-w-md">
                    <DialogHeader>
                        <DialogTitle className="flex items-center gap-2 text-base font-bold text-red-600">
                            <Trash2 className="w-5 h-5 text-red-600" />
                            Withdraw Product Context
                        </DialogTitle>
                        <DialogDescription className="text-xs">
                            Confirm withdrawal or soft-deletion of this product knowledge specification.
                        </DialogDescription>
                    </DialogHeader>

                    {contextToDelete && (
                        <div className="space-y-3 py-2 text-xs">
                            <div className="p-3 rounded-lg border border-border bg-muted/40 space-y-1.5">
                                <div className="flex items-center justify-between">
                                    <span className="font-semibold text-foreground">
                                        {contextToDelete.productName || contextToDelete.productId}
                                    </span>
                                    <Badge variant="outline" className="font-mono text-[10px]">
                                        {contextToDelete.version || 'v1.0'}
                                    </Badge>
                                </div>
                                <div className="flex items-center justify-between text-muted-foreground">
                                    <span>Product ID: <strong className="text-foreground">{contextToDelete.productId}</strong></span>
                                    <Badge
                                        variant="outline"
                                        className={
                                            contextToDelete.status === 'APPROVED' || contextToDelete.status === 'ACTIVE'
                                                ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 border-emerald-500/30'
                                                : contextToDelete.status === 'PENDING_APPROVAL'
                                                    ? 'bg-amber-500/12 text-amber-600 dark:text-amber-400 border-amber-500/30'
                                                    : contextToDelete.status === 'REJECTED'
                                                        ? 'bg-rose-500/12 text-rose-600 dark:text-rose-400 border-rose-500/30'
                                                        : 'bg-muted text-muted-foreground border-border'
                                        }
                                    >
                                        {contextToDelete.status}
                                    </Badge>
                                </div>
                            </div>

                            {/* Consequence callout */}
                            <div className={`p-3 rounded-md text-xs border ${
                                contextToDelete.status === 'APPROVED'
                                    ? 'bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-400'
                                    : contextToDelete.status === 'PENDING_APPROVAL'
                                    ? 'bg-blue-500/10 border-blue-500/30 text-blue-700 dark:text-blue-400'
                                    : 'bg-muted/60 border-border text-muted-foreground'
                            }`}>
                                <div className="flex items-start gap-2">
                                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                                    <div className="space-y-1">
                                        <p className="font-semibold">Consequences of Deletion:</p>
                                        <p>
                                            This product context will be archived and withdrawn from Parikshak. You may register a new context for this product at any time.
                                        </p>
                                        <p className="text-[11px] opacity-80 pt-1">
                                            Historical context versions, review evidence, and audit logs are permanently preserved (soft deletion).
                                        </p>
                                    </div>
                                </div>
                            </div>

                            <div className="space-y-1.5">
                                <Label className="text-xs font-semibold">Reason for Withdrawal (Optional)</Label>
                                <Input
                                    value={deleteReason}
                                    onChange={(e) => setDeleteReason(e.target.value)}
                                    placeholder="e.g. Obsolete architecture or superseded by updated build"
                                    className="h-8 text-xs"
                                />
                            </div>
                        </div>
                    )}

                    <DialogFooter>
                        <Button
                            type="button"
                            variant="outline"
                            onClick={() => setDeleteModalOpen(false)}
                            className="h-8 text-xs"
                            disabled={isDeleting}
                        >
                            Cancel
                        </Button>
                        <Button
                            type="button"
                            variant="destructive"
                            onClick={handleConfirmDelete}
                            disabled={isDeleting}
                            className="h-8 text-xs font-semibold gap-1 bg-red-600 hover:bg-red-700 text-white"
                        >
                            {isDeleting ? (
                                <>
                                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                    Withdrawing...
                                </>
                            ) : (
                                <>
                                    <Trash2 className="w-3.5 h-3.5" />
                                    Confirm Deletion
                                </>
                            )}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

        </div>
    );
};

export default KnowledgeAdmin;
