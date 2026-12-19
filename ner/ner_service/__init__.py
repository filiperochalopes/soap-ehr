"""Person-name detection service for soap-ehr (BERTimbau NER + NoHarm anony, both ONNX on CPU).

Receives clinical text, returns where each model sees a person's name. It knows nothing about
patients, records or where the text goes next: the app decides what to mask (see docs/labs/ner-02-execucao.md).
Text is never logged, echoed in errors or stored.
"""

SERVICE_VERSION = "0.1.0"
CONTRACT_VERSION = 1
