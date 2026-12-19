import Adw from 'gi://Adw';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

const PLANS = ['go', 'go-plus', 'go-teams'];

export default class OpenCodePricesPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage();
        window.add(page);

        const dataGroup = new Adw.PreferencesGroup({
            title: 'Data',
            description: 'How the model list is fetched and displayed.',
        });
        page.add(dataGroup);

        const intervalRow = new Adw.SpinRow({
            title: 'Auto-refresh interval',
            subtitle: 'Minutes between background refreshes',
            adjustment: new Gtk.Adjustment({
                value: settings.get_int('refresh-interval'),
                lower: 1,
                upper: 720,
                step_increment: 1,
                page_increment: 1,
            }),
        });
        intervalRow.connect('notify::value', () =>
            settings.set_int('refresh-interval', Math.round(intervalRow.value)));
        dataGroup.add(intervalRow);

        const countRow = new Adw.SpinRow({
            title: 'Models shown',
            subtitle: 'How many of the cheapest models to list per tab',
            adjustment: new Gtk.Adjustment({
                value: settings.get_int('max-models'),
                lower: 1,
                upper: 20,
                step_increment: 1,
                page_increment: 1,
            }),
        });
        countRow.connect('notify::value', () =>
            settings.set_int('max-models', Math.round(countRow.value)));
        dataGroup.add(countRow);

        const planRow = new Adw.ComboRow({
            title: 'Plan',
            subtitle: 'Which monthly allowance to show',
            model: Gtk.StringList.new(['Go', 'Go Plus', 'Go Teams']),
        });
        const planIndex = PLANS.indexOf(settings.get_string('plan'));
        planRow.set_selected(planIndex < 0 ? 0 : planIndex);
        planRow.connect('notify::selected', () =>
            settings.set_string('plan', PLANS[planRow.selected] ?? PLANS[0]));
        dataGroup.add(planRow);

        const displayGroup = new Adw.PreferencesGroup({title: 'Display'});
        page.add(displayGroup);

        const panelPriceRow = new Adw.SwitchRow({
            title: 'Cheapest price in panel',
            subtitle: 'Show the cheapest model\'s effective price next to the icon',
            active: settings.get_boolean('show-price-in-panel'),
        });
        panelPriceRow.connect('notify::active', () =>
            settings.set_boolean('show-price-in-panel', panelPriceRow.active));
        displayGroup.add(panelPriceRow);

        const notificationsRow = new Adw.SwitchRow({
            title: 'Notifications',
            subtitle: 'Notify when the cheapest model or featured set changes',
            active: settings.get_boolean('notifications-enabled'),
        });
        notificationsRow.connect('notify::active', () =>
            settings.set_boolean('notifications-enabled', notificationsRow.active));
        displayGroup.add(notificationsRow);

        this._window = window;
    }
}
