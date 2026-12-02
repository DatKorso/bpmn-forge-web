import { nestedLaneVariant } from './nested-lanes.js';

export function poolAnnotationVariant(xml, { vertical, collaboration, processOwned = false, tight = true }) {
  const internal = xml.match(/    <bpmn:textAnnotation id="Note".*\n    <bpmn:association id="Link".*\n/)[0];
  const note = internal.replace('sourceRef="Send" targetRef="Note"', 'sourceRef="Note" targetRef="Send"');
  const external = `    <bpmn:textAnnotation id="Outside"><bpmn:text>External note</bpmn:text></bpmn:textAnnotation>
    <bpmn:association id="ExternalLink" sourceRef="Send" targetRef="Outside" />
`;
  xml = xml.replace(internal, processOwned ? note : '')
    .replace('  </bpmn:collaboration>', (close) => (processOwned ? '' : note) + external + close)
    .replace('</bpmndi:BPMNPlane>', `  <bpmndi:BPMNShape id="Outside_di" bpmnElement="Outside">
        <dc:Bounds x="1280" y="565" width="118" height="34" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNEdge id="ExternalLink_di" bpmnElement="ExternalLink">
        <di:waypoint x="610" y="520" /><di:waypoint x="1280" y="582" />
      </bpmndi:BPMNEdge>
    </bpmndi:BPMNPlane>`);
  if (tight) {
    // Fits the imported pool but needs both axes of the packed pool to grow.
    xml = xml.replace('width="800" height="690"', 'width="1200" height="800"')
      .replace('x="650" y="430" width="118" height="34"', 'x="175" y="675" width="950" height="135"');
  }
  return nestedLaneVariant(xml, { vertical, collaboration, reverseDi: vertical });
}
