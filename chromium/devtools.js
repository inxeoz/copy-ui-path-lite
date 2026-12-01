const api = typeof browser !== 'undefined' ? browser : chrome;

api.devtools.panels.create('curl + response', 'icons/icon-48.png', 'panel.html', function () {});
