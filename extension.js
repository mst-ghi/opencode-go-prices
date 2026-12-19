import GObject from 'gi://GObject';
import St from 'gi://St';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const MODELS_URL = 'https://opencode.ai/inference/go/v1/models';
const CONSOLE_URL = 'https://opencode.ai/console/go';
const INPUT_WEIGHT = 0.75;
const OUTPUT_WEIGHT = 0.25;
const REFETCH_THROTTLE_SECONDS = 60;
const PANEL_ICON_NAME = 'starred-symbolic';

function getPrices(model) {
    const text = model?.cost?.text;
    return {
        input: Number(text?.input?.price ?? 0),
        output: Number(text?.output?.price ?? 0),
    };
}

function effectivePrice(model) {
    const {input, output} = getPrices(model);
    return input * INPUT_WEIGHT + output * OUTPUT_WEIGHT;
}

function priceText(model) {
    const {input, output} = getPrices(model);
    return `$${input.toFixed(2)} in / $${output.toFixed(2)} out per 1M`;
}

function allowanceText(model, plan) {
    const usage = model?.go?.monthly_usage;
    const value = usage?.[plan];
    if (value === undefined || value === null)
        return 'Allowance: —';
    return `Allowance: ${value}/mo (${plan})`;
}

// Tabs: FREE is effectivePrice === 0, NOT FREE is effectivePrice > 0.
// For the selected tab, pick the N cheapest chat models first, then bump the
// featured ones among them to the top. The API has no promotion expiry field:
// go.featured is the only "highlighted" signal, so it drives the badge and
// ordering, but there is never a countdown or end date.
function rankModels(models, maxModels, tab = 'all') {
    const chat = Array.isArray(models) ? models.filter(m => m.type === 'chat') : [];
    const priced = chat.map(model => ({model, price: effectivePrice(model)}));
    const scoped = priced.filter(({price}) => {
        if (tab === 'free')
            return price === 0;
        if (tab === 'paid')
            return price > 0;
        return true;
    });
    const cheapest = scoped
        .sort((a, b) => a.price - b.price)
        .slice(0, maxModels);
    return cheapest
        .sort((a, b) => {
            const featured =
                Number(!!b.model.go?.featured) - Number(!!a.model.go?.featured);
            return featured !== 0 ? featured : a.price - b.price;
        })
        .map(entry => entry.model);
}

const ModelRow = GObject.registerClass(
class ModelRow extends PopupMenu.PopupBaseMenuItem {
    _init(model, plan, stale, onCopy) {
        // Use a child button for clicks instead of the item's activate signal:
        // activating a PopupBaseMenuItem closes the whole menu, which would hide
        // the "Copied ..." toast before it can be read.
        super._init({
            style_class: 'opencode-model-row',
            reactive: false,
            activate: false,
            hover: false,
        });
        this._model = model;
        this._onCopy = onCopy;

        const column = new St.BoxLayout({vertical: true, x_expand: true});
        const top = new St.BoxLayout({x_expand: true});
        top.add_child(new St.Label({
            text: model.name || model.id,
            style_class: 'opencode-model-name',
            x_expand: true,
        }));
        if (model.go?.featured)
            top.add_child(new St.Label({text: 'FEATURED', style_class: 'opencode-badge'}));
        if (stale)
            top.add_child(new St.Label({text: 'STALE', style_class: 'opencode-stale'}));
        column.add_child(top);

        const provider = model.owned_by || '';
        column.add_child(new St.Label({
            text: provider ? `${provider} · ${model.id}` : model.id,
            style_class: 'opencode-model-id',
        }));

        const bottom = new St.BoxLayout({x_expand: true});
        bottom.add_child(new St.Label({
            text: priceText(model),
            style_class: 'opencode-model-price',
            x_expand: true,
        }));
        bottom.add_child(new St.Label({
            text: allowanceText(model, plan),
            style_class: 'opencode-model-allowance',
        }));
        column.add_child(bottom);

        const button = new St.Button({
            child: column,
            x_expand: true,
            can_focus: true,
        });
        button.connect('clicked', () => {
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, this._model.id);
            this._onCopy(this._model.id);
        });
        this.add_child(button);
    }
});

const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.0, 'OpenCode Prices');

        this._settings = extension.getSettings();
        this._session = new Soup.Session({timeout: 15});
        this._cancellable = null;
        this._decoder = new TextDecoder('utf-8');
        this._cache = null;
        this._lastFetchAt = 0;
        this._lastSignature = null;
        this._isFetching = false;
        this._autoRefreshId = 0;
        this._toastSourceId = 0;
        this._settingsChangedId = 0;
        this._activeTab = 'free';
        this._tabButtons = {};

        this.add_child(new St.Icon({
            icon_name: PANEL_ICON_NAME,
            style_class: 'system-status-icon',
        }));
        this._priceLabel = new St.Label({
            text: '',
            style_class: 'opencode-panel-price',
        });
        this.add_child(this._priceLabel);

        this._buildMenu();
        this.menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this._maybeFetch();
        });

        this._settingsChangedId = this._settings.connect(
            'changed::refresh-interval', () => this._resetAutoRefresh());
        this._resetAutoRefresh();
        this._refresh(true);
    }

    _buildMenu() {
        const header = new PopupMenu.PopupBaseMenuItem({
            activate: false,
            reactive: false,
            hover: false,
        });
        header.add_child(new St.Label({
            text: 'OpenCode Prices',
            style_class: 'opencode-title',
        }));
        this._updatedLabel = new St.Label({
            text: 'Not fetched yet',
            style_class: 'opencode-updated',
            x_expand: true,
        });
        header.add_child(this._updatedLabel);
        const refreshButton = new St.Button({
            child: new St.Icon({
                icon_name: 'view-refresh-symbolic',
                style_class: 'popup-menu-icon',
            }),
            style_class: 'opencode-refresh-button',
            can_focus: true,
        });
        refreshButton.connect('clicked', () => this._refresh(true));
        header.add_child(refreshButton);
        this.menu.addMenuItem(header);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const tabs = new PopupMenu.PopupBaseMenuItem({
            activate: false,
            reactive: false,
            hover: false,
        });
        for (const [tab, label] of [['free', 'FREE'], ['paid', 'NOT FREE']]) {
            const button = new St.Button({
                child: new St.Label({text: label}),
                style_class: `opencode-tab${
                    tab === this._activeTab ? ' opencode-tab-active' : ''}`,
                x_expand: true,
                can_focus: true,
            });
            button.connect('clicked', () => this._setTab(tab));
            this._tabButtons[tab] = button;
            tabs.add_child(button);
        }
        this.menu.addMenuItem(tabs);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._modelsSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._modelsSection);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._toastLabel = new St.Label({text: '', style_class: 'opencode-toast'});
        this._toastItem = new PopupMenu.PopupBaseMenuItem({
            activate: false,
            hover: false,
        });
        this._toastItem.add_child(this._toastLabel);
        this._toastItem.visible = false;
        this.menu.addMenuItem(this._toastItem);

        const footer = new PopupMenu.PopupMenuItem('View all models');
        footer.connect('activate', () =>
            Gio.AppInfo.launch_default_for_uri(CONSOLE_URL, null));
        this.menu.addMenuItem(footer);
    }

    _setTab(tab) {
        if (this._activeTab === tab)
            return;
        this._activeTab = tab;
        for (const [name, button] of Object.entries(this._tabButtons)) {
            if (name === tab)
                button.add_style_class_name('opencode-tab-active');
            else
                button.remove_style_class_name('opencode-tab-active');
        }
        this._renderFromCache();
    }

    _messageRow(text, withRetry) {
        const row = new PopupMenu.PopupBaseMenuItem({activate: false, hover: false});
        row.add_child(new St.Label({
            text,
            style_class: 'opencode-message',
            x_expand: true,
        }));
        if (withRetry) {
            const retry = new St.Button({
                child: new St.Icon({
                    icon_name: 'view-refresh-symbolic',
                    style_class: 'popup-menu-icon',
                }),
                style_class: 'opencode-refresh-button',
                can_focus: true,
            });
            retry.connect('clicked', () => this._refresh(true));
            row.add_child(retry);
        }
        return row;
    }

    _showLoading() {
        this._modelsSection.removeAll();
        const row = new PopupMenu.PopupBaseMenuItem({activate: false, reactive: false});
        row.add_child(new St.Icon({icon_name: 'content-loading-symbolic'}));
        row.add_child(new St.Label({text: 'Loading models…', style_class: 'opencode-message'}));
        this._modelsSection.addMenuItem(row);
        this._updatedLabel.text = 'Updating…';
    }

    _showError(message) {
        this._modelsSection.removeAll();
        this._modelsSection.addMenuItem(
            this._messageRow(`Could not load models: ${message}`, true));
        this._updatedLabel.text = 'Update failed';
    }

    _showModels(models, stale, emptyMessage = 'No chat models available') {
        this._modelsSection.removeAll();
        if (models.length === 0) {
            this._modelsSection.addMenuItem(
                this._messageRow(emptyMessage, false));
            return;
        }
        const plan = this._settings.get_string('plan');
        for (const model of models) {
            this._modelsSection.addMenuItem(
                new ModelRow(model, plan, stale, id => this._showToast(`Copied ${id}`)));
        }
    }

    _showToast(text) {
        this._toastLabel.text = text;
        this._toastItem.visible = true;
        if (this._toastSourceId)
            GLib.source_remove(this._toastSourceId);
        this._toastSourceId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, 2, () => {
                this._toastItem.visible = false;
                this._toastLabel.text = '';
                this._toastSourceId = 0;
                return GLib.SOURCE_REMOVE;
            });
    }

    _formatUpdated(timestamp) {
        if (!timestamp)
            return 'Not fetched yet';
        const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60000));
        if (minutes < 1)
            return 'Updated just now';
        if (minutes < 60)
            return `Updated ${minutes} min ago`;
        return `Updated ${new Date(timestamp).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
        })}`;
    }

    _renderFromCache(stale = false) {
        if (!this._cache)
            return;
        const maxModels = this._settings.get_int('max-models');
        const ranked = rankModels(this._cache.models, maxModels, this._activeTab);
        const emptyMessage = this._activeTab === 'free'
            ? 'No free chat models available'
            : 'No paid chat models available';
        this._showModels(ranked, stale, emptyMessage);
        this._updatedLabel.text =
            `${this._formatUpdated(this._cache.at)}${stale ? ' (stale)' : ''}`;

        // The panel price follows the overall cheapest chat model, not the tab.
        const cheapest = rankModels(this._cache.models, maxModels)[0];
        this._priceLabel.text =
            this._settings.get_boolean('show-price-in-panel') && cheapest
                ? `$${effectivePrice(cheapest).toFixed(2)}`
                : '';
    }

    _resetAutoRefresh() {
        if (this._autoRefreshId) {
            GLib.source_remove(this._autoRefreshId);
            this._autoRefreshId = 0;
        }
        const minutes = this._settings.get_int('refresh-interval');
        this._autoRefreshId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT, minutes * 60, () => {
                this._refresh(true);
                return GLib.SOURCE_CONTINUE;
            });
    }

    async _fetchModels() {
        const message = Soup.Message.new('GET', MODELS_URL);
        const cancellable = new Gio.Cancellable();
        this._cancellable = cancellable;
        try {
            const bytes = await this._session.send_and_read_async(
                message, GLib.PRIORITY_DEFAULT, cancellable);
            if (message.status_code !== 200)
                throw new Error(`HTTP ${message.status_code}`);
            const payload = JSON.parse(this._decoder.decode(bytes.get_data()));
            if (!Array.isArray(payload.data))
                throw new Error('Unexpected response shape');
            return payload.data;
        } finally {
            if (this._cancellable === cancellable)
                this._cancellable = null;
        }
    }

    _maybeNotify(models) {
        const ranked = rankModels(models, this._settings.get_int('max-models'));
        const cheapest = ranked[0]?.id ?? '';
        const featured = ranked.filter(m => m.go?.featured).map(m => m.id).join(',');
        const signature = `${cheapest}|${featured}`;
        const previous = this._lastSignature;
        this._lastSignature = signature;
        if (previous !== null && previous !== signature &&
            this._settings.get_boolean('notifications-enabled')) {
            Main.notify('OpenCode Prices', 'The cheapest or featured model list changed.');
        }
    }

    async _refresh(force = false) {
        if (this._isFetching)
            return;
        if (!force && this._cache &&
            Date.now() - this._lastFetchAt < REFETCH_THROTTLE_SECONDS * 1000) {
            this._renderFromCache();
            return;
        }
        if (this._cancellable)
            this._cancellable.cancel();
        this._isFetching = true;
        if (!this._cache)
            this._showLoading();
        try {
            const models = await this._fetchModels();
            this._cache = {models, at: Date.now()};
            this._lastFetchAt = Date.now();
            this._maybeNotify(models);
            this._renderFromCache();
        } catch (error) {
            if (error?.code === Gio.IOErrorEnum.CANCELLED)
                return;
            const message = error?.message ?? String(error);
            if (this._cache)
                this._renderFromCache(true);
            else
                this._showError(message);
        } finally {
            this._isFetching = false;
        }
    }

    _maybeFetch() {
        this._refresh(!this._cache);
    }

    destroy() {
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        if (this._autoRefreshId) {
            GLib.source_remove(this._autoRefreshId);
            this._autoRefreshId = 0;
        }
        if (this._toastSourceId) {
            GLib.source_remove(this._toastSourceId);
            this._toastSourceId = 0;
        }
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }
        this._session = null;
        super.destroy();
    }
});

export default class OpenCodePricesExtension extends Extension {
    enable() {
        this._indicator = new Indicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
