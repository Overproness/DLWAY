import { useAccount, SignedOutNotice } from "../../components/studio/settings/AccountSections";
// Bundled only by workspace-stability.mjs into a temporary directory for isolated browser QA.
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { StudioAuthGate } from "../../components/auth/StudioAuthGate";
import * as projects from '../../lib/project-store';
import { useDatasetStore } from '../../lib/dataHub/store/datasetStore';
import * as storage from '../../lib/dataHub/storage/opfs';
import * as legacyStorage from '../../lib/dataHub/storage';
import { assertDatasetAvailable } from '../../lib/dataHub/dependencies';
import { bindPrepFlowProject } from '../../hooks/use-prepflow-project';
import { usePrepFlowStore } from '../../lib/ml/preprocessing/prepFlowStore';
import { useAccountStore } from '../../lib/account-store';
function mountAccount() {
    const host = document.createElement("div");
    document.body.appendChild(host);
    function AccountStatus() {
        const { account, loading, signedIn, error } = useAccount();
        return account ? createElement("p", null, "Account ready") : createElement(SignedOutNotice, { loading, signedIn, error });
    }
    createRoot(host).render(createElement(AccountStatus));
}
function mountGate() {
    const host = document.createElement("div");
    document.body.appendChild(host);
    createRoot(host).render(createElement(StudioAuthGate, { children: createElement("input", { "aria-label": "Workspace draft", defaultValue: "unsaved work" }) }));
}
Object.assign(window, { qa: { mountAccount, mountGate, projects, useDatasetStore, storage, legacyStorage, assertDatasetAvailable, bindPrepFlowProject, usePrepFlowStore, useAccountStore } });
