导入任务会重用已经定位在数据开始处的 InputStream。接收方法须消费全部剩余字节，流的 available() 可能为零而未到 EOF。
