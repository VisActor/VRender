/**
 * @jest-environment node
 */

declare const require: any;
export {};

describe('Stage html/react attribute option safety', () => {
  afterEach(() => {
    delete (Object.prototype as any).enableHtmlAttribute;
    delete (Object.prototype as any).ReactDOM;
  });

  test('does not enable HtmlAttributePlugin or ReactAttributePlugin from inherited Object.prototype properties', () => {
    jest.isolateModules(() => {
      const { createNodeSmokeStage } = require('../smoke/node-smoke-stage');
      const { registerHtmlAttributePlugin } = require('../../../src/plugins/builtin-plugin/html-attribute-plugin');
      const { registerReactAttributePlugin } = require('../../../src/plugins/builtin-plugin/react-attribute-plugin');

      registerHtmlAttributePlugin();
      registerReactAttributePlugin();

      (Object.prototype as any).enableHtmlAttribute = true;
      (Object.prototype as any).ReactDOM = { render: (): void => undefined };

      const stage = createNodeSmokeStage({
        width: 200,
        height: 100,
        autoRender: false,
        autoRefresh: false,
        disableDirtyBounds: true,
        background: 'transparent'
      });

      expect(stage.pluginService.findPluginsByName('HtmlAttributePlugin')).toHaveLength(0);
      expect(stage.pluginService.findPluginsByName('ReactAttributePlugin')).toHaveLength(0);
      stage.release();
    });
  });

  test('enables HtmlAttributePlugin when enableHtmlAttribute is explicitly provided as own property', () => {
    jest.isolateModules(() => {
      const { createNodeSmokeStage } = require('../smoke/node-smoke-stage');
      const { registerHtmlAttributePlugin } = require('../../../src/plugins/builtin-plugin/html-attribute-plugin');

      registerHtmlAttributePlugin();

      const stage = createNodeSmokeStage({
        width: 200,
        height: 100,
        autoRender: false,
        autoRefresh: false,
        disableDirtyBounds: true,
        background: 'transparent',
        enableHtmlAttribute: true
      });

      expect(stage.pluginService.findPluginsByName('HtmlAttributePlugin')).toHaveLength(1);
      stage.release();
    });
  });
});
