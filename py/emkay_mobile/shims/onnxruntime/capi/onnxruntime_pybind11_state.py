"""The exceptions of onnxruntime's native module, for plugins that catch them (onnx-asr)."""


class Fail(RuntimeError):
    pass


class InvalidArgument(ValueError):
    pass


class NoSuchFile(RuntimeError):
    pass


class InvalidProtobuf(RuntimeError):
    pass


class RuntimeException(RuntimeError):
    pass


class NotImplemented(NotImplementedError):
    pass
